/**
 * Runs heavy work in a Web Worker so the page stays responsive (falls back to the main thread
 * if workers are unavailable). Cloud solving is used when signed in; a failed cloud call is
 * labelled as browser fallback — never as AWS.
 */
import type { SolveInput, SolveResult } from '../../shared/types';
import type { RepairPlan } from '../../shared/repair';
import type { FixPatch, FixSimulation } from '../../shared/conflicts';
import { cloudSolveRaw, setStatus } from './cloud';
import { isChairId, isChairMode } from '../../shared/chairs';
import { SolveInputSchema } from '../../shared/schema';

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

function getWorker(): Worker | null {
  if (worker) return worker;
  try {
    worker = new Worker(new URL('./solver.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (ev: MessageEvent<{ id: number; ok: boolean; out?: unknown; error?: string }>) => {
      const p = pending.get(ev.data.id);
      if (!p) return;
      pending.delete(ev.data.id);
      if (ev.data.ok) p.resolve(ev.data.out);
      else p.reject(new Error(ev.data.error));
    };
    worker.onerror = () => {
      for (const p of pending.values()) p.reject(new Error('Solver worker crashed'));
      pending.clear();
      worker = null;
    };
    return worker;
  } catch {
    return null;
  }
}

function inWorker<T>(msg: Record<string, unknown>): Promise<T> {
  const w = getWorker();
  if (!w) return runInline<T>(msg);
  const id = ++seq;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
    w.postMessage({ ...msg, id });
  });
}

async function runInline<T>(msg: Record<string, unknown>): Promise<T> {
  const { solve } = await import('../../shared/solver');
  const { planRepair } = await import('../../shared/repair');
  const { simulateFix } = await import('../../shared/conflicts');
  if (msg.kind === 'solve') return solve(msg.input as SolveInput) as T;
  if (msg.kind === 'repair') return planRepair(msg.input as SolveInput, msg.baseline as Record<string, string>, { compareFresh: true }) as T;
  return simulateFix(msg.input as SolveInput, msg.current as SolveResult, msg.patch as FixPatch, solve) as T;
}

export interface SolveRun {
  result: SolveResult;
  engine: 'aws-lambda' | 'browser';
  note?: string;
  roundTripMs: number;
}

const looksLikeResult = (r: unknown): r is SolveResult =>
  !!r && typeof r === 'object' && typeof (r as SolveResult).assignment === 'object' && typeof (r as SolveResult).status === 'string' && !!(r as SolveResult).report && !!(r as SolveResult).meta;

export async function runSolve(input: SolveInput, useCloud: boolean): Promise<SolveRun> {
  const t0 = performance.now();
  const checked = SolveInputSchema.safeParse(input);
  if (!checked.success) throw new Error(`Invalid input: ${checked.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  if (useCloud) {
    try {
      const r = await cloudSolveRaw(input);
      if (!r.ok) throw new Error((r.errors ?? ['Cloud solver rejected the input']).join('; '));
      if (!looksLikeResult(r.result)) throw new Error('Unexpected response shape from the cloud solver');
      const result = r.result;
      // An older backend would ignore the chair layout and seat people at tables. Never show that as an AWS result.
      if (isChairMode(input) && Object.values(result.assignment).some((id) => !isChairId(id))) throw new Error('The deployed AWS solver does not support Chair Mode yet. Redeploy the backend.');
      result.meta.roundTripMs = r.roundTripMs;
      setStatus({ state: 'cloud-ok', detail: `Solved on AWS Lambda (${result.meta.computeMs} ms compute, ${r.roundTripMs} ms round trip)`, correlationId: r.correlationId, serverMs: r.serverMs, roundTripMs: r.roundTripMs });
      return { result, engine: 'aws-lambda', roundTripMs: r.roundTripMs };
    } catch (e) {
      const result = await inWorker<SolveResult>({ kind: 'solve', input });
      setStatus({ state: 'fallback', detail: `AWS solve failed (${(e as Error).message}); solved in this browser instead.` });
      return { result, engine: 'browser', note: `Cloud solve failed — solved in this browser. (${(e as Error).message})`, roundTripMs: Math.round(performance.now() - t0) };
    }
  }
  const result = await inWorker<SolveResult>({ kind: 'solve', input });
  return { result, engine: 'browser', roundTripMs: Math.round(performance.now() - t0) };
}

export const runRepair = (input: SolveInput, baseline: Record<string, string>) => inWorker<RepairPlan>({ kind: 'repair', input, baseline });
export const runSimulateFix = (input: SolveInput, current: SolveResult, patch: FixPatch) => inWorker<FixSimulation>({ kind: 'simulate', input, current, patch });
