/// <reference lib="webworker" />
import { solve } from '../../shared/solver';
import { planRepair } from '../../shared/repair';
import { simulateFix, type FixPatch } from '../../shared/conflicts';
import type { SolveInput, SolveResult } from '../../shared/types';

type Msg =
  | { id: number; kind: 'solve'; input: SolveInput }
  | { id: number; kind: 'repair'; input: SolveInput; baseline: Record<string, string> }
  | { id: number; kind: 'simulate'; input: SolveInput; current: SolveResult; patch: FixPatch };

self.onmessage = (ev: MessageEvent<Msg>) => {
  const m = ev.data;
  try {
    let out: unknown;
    if (m.kind === 'solve') out = solve(m.input);
    else if (m.kind === 'repair') out = planRepair(m.input, m.baseline, { compareFresh: true });
    else out = simulateFix(m.input, m.current, m.patch, solve);
    (self as unknown as Worker).postMessage({ id: m.id, ok: true, out });
  } catch (e) {
    (self as unknown as Worker).postMessage({ id: m.id, ok: false, error: (e as Error).message });
  }
};
