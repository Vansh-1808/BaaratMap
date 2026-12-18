/**
 * Talks to the AWS backend when it is deployed (amplify_outputs.json present),
 * otherwise runs the same solver in the browser so the app always works.
 */
import type { Constraint, Guest, SolveInput, SolveResult } from '../shared/types';
import type { Schema } from '../amplify/data/resource';
import { solve } from '../shared/solver';
import { parseRulesOffline } from '../shared/rules';

// amplify_outputs.json is created by `npx ampx sandbox` or an Amplify Hosting deploy.
const outputs = import.meta.glob('../amplify_outputs.json', { eager: true, import: 'default' });
const config = Object.values(outputs)[0] as Record<string, unknown> | undefined;

export const cloudConfigured = !!config;

type DataClient = ReturnType<typeof import('aws-amplify/data').generateClient<Schema>>;
let clientPromise: Promise<DataClient> | null = null;

function getClient(): Promise<DataClient> | null {
  if (!config) return null;
  if (!clientPromise) {
    clientPromise = (async () => {
      const { Amplify } = await import('aws-amplify');
      const { generateClient } = await import('aws-amplify/data');
      Amplify.configure(config);
      return generateClient<Schema>();
    })();
  }
  return clientPromise;
}

const parseJson = <T,>(v: unknown): T => {
  let x = v;
  for (let k = 0; k < 3 && typeof x === 'string'; k++) x = JSON.parse(x);
  return x as T;
};

export type Engine = 'aws-lambda' | 'browser';

export async function solveSeating(input: SolveInput): Promise<{ result: SolveResult; engine: Engine; note?: string }> {
  const c = getClient();
  if (c) {
    try {
      const client = await c;
      const { data, errors } = await client.queries.solveSeating({ input: JSON.stringify(input) });
      if (errors?.length) throw new Error(errors.map((e) => e.message).join('; '));
      return { result: parseJson<SolveResult>(data), engine: 'aws-lambda' };
    } catch (e) {
      return { result: solve(input), engine: 'browser', note: `AWS call failed, solved in browser: ${(e as Error).message}` };
    }
  }
  return { result: solve(input), engine: 'browser' };
}

export async function parseRules(
  text: string,
  guests: Guest[],
): Promise<{ constraints: Constraint[]; unmatched: string[]; engine: string }> {
  const c = getClient();
  if (c) {
    try {
      const client = await c;
      const slim = guests.map(({ id, name, family, tags, rsvp }) => ({ id, name, family, tags, rsvp }));
      const { data, errors } = await client.queries.parseRules({ text, guests: JSON.stringify(slim) });
      if (errors?.length) throw new Error(errors.map((e) => e.message).join('; '));
      return parseJson(data);
    } catch {
      /* fall through to offline parser */
    }
  }
  return { ...parseRulesOffline(text, guests), engine: 'offline' };
}

export interface SavedPlan {
  id: string;
  name: string;
  createdAt: string;
  input: SolveInput;
  result: SolveResult;
}

export async function savePlan(name: string, input: SolveInput, result: SolveResult): Promise<void> {
  const c = getClient();
  if (!c) throw new Error('Deploy the AWS backend to save plans to the cloud.');
  const client = await c;
  const { errors } = await client.models.SeatingPlan.create({
    name,
    input: JSON.stringify(input),
    result: JSON.stringify(result),
  });
  if (errors?.length) throw new Error(errors.map((e) => e.message).join('; '));
}

export async function listPlans(): Promise<SavedPlan[]> {
  const c = getClient();
  if (!c) return [];
  const client = await c;
  const { data } = await client.models.SeatingPlan.list();
  return data
    .map((p) => ({
      id: p.id,
      name: p.name,
      createdAt: p.createdAt,
      input: parseJson<SolveInput>(p.input),
      result: parseJson<SolveResult>(p.result),
    }))
    .sort((x, y) => y.createdAt.localeCompare(x.createdAt));
}
