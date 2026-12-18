/**
 * Emergency replanning: given the published plan and the changed input, compute two evaluated
 * alternatives and a recommendation. Mandatory rules are never traded for stability — both
 * alternatives come from the same validated solver.
 */
import type { SolveInput, SolveResult } from './types';
import { solve } from './solver';
import { diffAssignments, type ChangeSet } from './plan';

export interface RepairOption {
  key: 'minDisruption' | 'maxComfort';
  label: string;
  result: SolveResult;
  changes: ChangeSet;
  summary: string;
}

export interface RepairPlan {
  options: RepairOption[];
  recommended: RepairOption['key'];
  why: string;
  identical: boolean;
  fresh?: { moved: number; ms: number };
}

const softScore = (r: SolveResult) => r.report.soft.length;

export function planRepair(
  newInput: SolveInput,
  baseline: Record<string, string>,
  opts: { compareFresh?: boolean; solver?: (i: SolveInput) => SolveResult } = {},
): RepairPlan {
  const run = opts.solver ?? solve;
  const mk = (key: RepairOption['key'], label: string): RepairOption => {
    const result = run({ ...newInput, previous: baseline, settings: { ...newInput.settings, mode: key } });
    const changes = diffAssignments(baseline, result.assignment, newInput.guests, newInput.settings.includeMaybe);
    const m = result.report.metrics;
    const st = m.stability;
    const summary =
      `${m.assigned}/${m.attending} seated · ${changes.relocated.length} moved · ${changes.newlyUnseated.length} lost their seat` +
      (st?.retentionRate != null ? ` · ${(st.retentionRate * 100).toFixed(1)}% kept their table` : '') +
      ` · ${m.elders.warm}/${m.elders.total} elders warm · ${m.families.together}/${m.families.total} families together`;
    return { key, label, result, changes, summary };
  };
  const minD = mk('minDisruption', 'Minimum disruption');
  const maxC = mk('maxComfort', 'Maximum comfort');
  const same = JSON.stringify(minD.result.assignment) === JSON.stringify(maxC.result.assignment);

  let recommended: RepairOption['key'] = 'minDisruption';
  let why: string;
  const seatedMin = minD.result.report.metrics.assigned;
  const seatedMax = maxC.result.report.metrics.assigned;
  if (same) why = 'Both strategies produced the same plan.';
  else if (seatedMax > seatedMin) {
    recommended = 'maxComfort';
    why = `Maximum comfort seats ${seatedMax - seatedMin} more guest(s); seating everyone comes before stability.`;
  } else if (seatedMin > seatedMax) why = `Minimum disruption seats ${seatedMin - seatedMax} more guest(s).`;
  else {
    const extraMoves = maxC.changes.relocated.length - minD.changes.relocated.length;
    const fewerIssues = softScore(minD.result) - softScore(maxC.result);
    if (extraMoves > 0 && fewerIssues > 0 && fewerIssues * 3 >= extraMoves) {
      recommended = 'maxComfort';
      why = `Maximum comfort fixes ${fewerIssues} more preference issue(s) for ${extraMoves} extra move(s).`;
    } else why = `Minimum disruption moves ${Math.max(0, extraMoves)} fewer guest(s) with ${Math.max(0, -fewerIssues)} more unmet preference(s) — on the wedding day, fewer moves win.`;
  }

  let fresh: RepairPlan['fresh'];
  if (opts.compareFresh) {
    const f = run({ ...newInput, previous: undefined, settings: { ...newInput.settings, mode: 'fresh' } });
    fresh = { moved: Object.keys(baseline).filter((id) => id in f.assignment && f.assignment[id] !== baseline[id]).length, ms: f.meta.computeMs };
  }
  return { options: [minD, maxC], recommended, why, identical: same, fresh };
}
