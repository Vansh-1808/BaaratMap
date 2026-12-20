/**
 * AWS connection + truthful status.
 * "Configured" only means amplify_outputs.json exists. We claim cloud execution only after a call
 * actually succeeded, and we show fallback explicitly when a cloud call failed.
 */
import { useSyncExternalStore } from 'react';
import type { Schema } from '../../amplify/data/resource';

const outputs = import.meta.glob('../../amplify_outputs.json', { eager: true, import: 'default' });
export const cloudConfig = Object.values(outputs)[0] as Record<string, unknown> | undefined;
export const cloudConfigured = !!cloudConfig;

export type CloudState = 'local' | 'configured' | 'signed-in' | 'cloud-ok' | 'fallback' | 'unavailable';
export interface CloudStatus {
  state: CloudState;
  detail: string;
  correlationId?: string;
  serverMs?: number;
  roundTripMs?: number;
  at?: string;
  user?: string;
}

let status: CloudStatus = cloudConfigured
  ? { state: 'configured', detail: 'AWS backend configured — sign in to use it.' }
  : { state: 'local', detail: 'Local demo: everything runs in this browser. No AWS backend is configured.' };
const listeners = new Set<() => void>();
export function setStatus(s: Partial<CloudStatus> & { state: CloudState }) {
  status = { ...status, ...s, at: new Date().toISOString() };
  listeners.forEach((l) => l());
}
export const getStatus = () => status;
export function useCloudStatus(): CloudStatus {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => status,
  );
}

let configured = false;
export async function ensureAmplify(): Promise<boolean> {
  if (!cloudConfig) return false;
  if (!configured) {
    const { Amplify } = await import('aws-amplify');
    Amplify.configure(cloudConfig);
    configured = true;
  }
  return true;
}

type DataClient = ReturnType<typeof import('aws-amplify/data').generateClient<Schema>>;
const clients: Partial<Record<'userPool' | 'apiKey', Promise<DataClient>>> = {};
async function client(authMode: 'userPool' | 'apiKey' = 'userPool'): Promise<DataClient> {
  if (!(await ensureAmplify())) throw new CloudError('NOT_CONFIGURED', 'No AWS backend configured.');
  if (!clients[authMode]) clients[authMode] = import('aws-amplify/data').then(({ generateClient }) => generateClient<Schema>({ authMode }));
  return clients[authMode]!;
}

export class CloudError extends Error {
  constructor(public code: string, message: string, public details: string[] = [], public correlationId?: string) {
    super(message);
  }
}

/** Amplify rejects with plain objects or library errors; turn them into something a planner can act on. */
export function friendlyCloudError(e: unknown): CloudError {
  if (e instanceof CloudError) return e;
  const o = e as { name?: string; message?: string; errors?: Array<{ message?: string }> } | null;
  const text = o?.errors?.map((x) => x.message).filter(Boolean).join('; ') || o?.message || 'Request failed.';
  const all = `${o?.name ?? ''} ${text}`;
  if (/NoSignedUser|UserUnAuthenticated|NotAuthorized|Unauthorized|no current user|No federated jwt/i.test(all)) return new CloudError('SESSION', 'Your session has ended. Sign in again. Your latest changes are not saved yet.');
  if (/network|failed to fetch|load failed/i.test(all)) return new CloudError('NETWORK', 'Could not reach AWS. Check your internet connection and try again.');
  if (/time(d)? ?out/i.test(all)) return new CloudError('TIMEOUT', 'AWS took too long to answer. Try again.');
  return new CloudError('GRAPHQL', text);
}
async function send<T extends { errors?: unknown }>(run: () => Promise<T>): Promise<T> {
  const res = await run().catch((e) => {
    throw friendlyCloudError(e);
  });
  if ((res.errors as unknown[] | undefined)?.length) throw friendlyCloudError(res);
  return res;
}

export const parseJson = <T,>(v: unknown): T => {
  let x = v;
  for (let k = 0; k < 3 && typeof x === 'string'; k++) x = JSON.parse(x);
  return x as T;
};

export async function currentUser(): Promise<string | null> {
  if (!(await ensureAmplify())) return null;
  try {
    const { getCurrentUser } = await import('aws-amplify/auth');
    const u = await getCurrentUser();
    return u.signInDetails?.loginId ?? u.username;
  } catch {
    return null;
  }
}
export async function signOutCloud() {
  if (!(await ensureAmplify())) return;
  const { signOut } = await import('aws-amplify/auth');
  await signOut();
  setStatus({ state: 'configured', detail: 'Signed out.', user: undefined });
}

interface Envelope<T> {
  ok: boolean;
  data?: T;
  code?: string;
  message?: string;
  details?: string[];
  correlationId?: string;
  serverMs?: number;
}

/** Call a planner operation on the plan-ops Lambda. */
export async function plannerCall<T>(op: string, payload: unknown, mutation: boolean): Promise<T> {
  const c = await client();
  const t0 = performance.now();
  const args = { op, payload: JSON.stringify(payload ?? {}) };
  const res = await send(() => (mutation ? c.mutations.plannerMutation(args) : c.queries.plannerQuery(args)));
  const env = parseJson<Envelope<T>>(res.data);
  if (!env || typeof env !== 'object' || typeof env.ok !== 'boolean') throw new CloudError('BAD_RESPONSE', 'Unexpected response from the server.');
  if (!env.ok) throw new CloudError(env.code ?? 'ERROR', env.message ?? 'Request failed.', env.details ?? [], env.correlationId);
  setStatus({ state: 'cloud-ok', detail: `Last cloud call: ${op}`, correlationId: env.correlationId, serverMs: env.serverMs, roundTripMs: Math.round(performance.now() - t0) });
  return env.data as T;
}

export async function cloudSolveRaw(input: unknown): Promise<{ result?: unknown; correlationId?: string; serverMs?: number; roundTripMs: number; errors?: string[]; ok: boolean }> {
  const c = await client();
  const t0 = performance.now();
  const res = await send(() => c.queries.solveSeating({ input: JSON.stringify(input) }));
  const env = parseJson<{ ok: boolean; result?: unknown; errors?: string[]; correlationId?: string; serverMs?: number }>(res.data);
  if (!env || typeof env.ok !== 'boolean') throw new CloudError('BAD_RESPONSE', 'Unexpected response from the solver.');
  return { ...env, roundTripMs: Math.round(performance.now() - t0) };
}

export async function cloudParseRaw(text: string): Promise<{ ok: boolean; structured?: unknown; reason?: string; correlationId?: string; serverMs?: number; roundTripMs: number; modelId?: string }> {
  const c = await client();
  const t0 = performance.now();
  const res = await send(() => c.queries.parseRules({ text }));
  const env = parseJson<{ ok: boolean; structured?: unknown; reason?: string; correlationId?: string; serverMs?: number; modelId?: string }>(res.data);
  return { ...env, roundTripMs: Math.round(performance.now() - t0) };
}

export async function cloudGuestLookup(token: string): Promise<unknown> {
  const c = await client('apiKey');
  const res = await send(() => c.queries.guestLookup({ token }));
  return parseJson(res.data);
}

export async function healthCheck(): Promise<boolean> {
  try {
    const t0 = performance.now();
    await plannerCall<{ ok: boolean }>('health', {}, false);
    setStatus({ state: 'cloud-ok', detail: `Health check passed (${Math.round(performance.now() - t0)} ms round trip)` });
    return true;
  } catch (e) {
    setStatus({ state: 'unavailable', detail: `Health check failed: ${(e as Error).message}` });
    return false;
  }
}
