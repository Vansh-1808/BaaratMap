/**
 * Emergency replanning: given the published plan and the changed input, compute two evaluated
 * alternatives and a recommendation. Mandatory rules are never traded for stability — both
 * alternatives come from the same validated solver.
 */
import type { SolveInput, SolveResult } from './types';
import { solve } from './solver';
import { diffAssignments, type ChangeSet } from './plan';
import { isChairMode } from './chairs';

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
  publishable: boolean; // at least one option seats everyone
  fresh?: { moved: number; ms: number };
}

const softScore = (r: SolveResult) => r.report.soft.length;

export function planRepair(
  newInput: SolveInput,
  baseline: Record<string, string>,
  opts: { compareFresh?: boolean; solver?: (i: SolveInput, start?: Record<string, string>) => SolveResult } = {},
): RepairPlan {
  const run = opts.solver ?? solve;
  const chair = isChairMode(newInput);
  const mk = (key: RepairOption['key'], label: string, start?: Record<string, string>): RepairOption => {
    const result = run({ ...newInput, previous: baseline, settings: { ...newInput.settings, mode: key } }, start);
    const changes = diffAssignments(baseline, result.assignment, newInput.guests, newInput.settings.includeMaybe);
    const m = result.report.metrics;
    const st = m.stability;
    const summary =
      `${m.assigned}/${m.attending} seated · ${changes.relocated.length} moved · ${changes.newlyUnseated.length} lost their seat` +
      (st?.retentionRate != null ? ` · ${(st.retentionRate * 100).toFixed(1)}% kept their ${chair ? 'chair' : 'table'}` : '') +
      ` · ${m.elders.warm}/${m.elders.total} elders warm · ${m.families.together}/${m.families.total} families together`;
    return { key, label, result, changes, summary };
  };
  const minD = mk('minDisruption', 'Minimum disruption');
  // Start from the minimum-disruption plan, so extra moves are only made where they improve comfort.
  const maxC = mk('maxComfort', 'Maximum comfort', minD.result.assignment);
  const same = JSON.stringify(minD.result.assignment) === JSON.stringify(maxC.result.assignment);

  const plural = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
  let recommended: RepairOption['key'] = 'minDisruption';
  let why: string;
  const mMin = minD.result.report.metrics;
  const mMax = maxC.result.report.metrics;
  const publishable = minD.result.status === 'FEASIBLE_COMPLETE' || maxC.result.status === 'FEASIBLE_COMPLETE';
  if (same) why = 'Both strategies produced the same plan.';
  else if (mMax.assigned > mMin.assigned) {
    recommended = 'maxComfort';
    why = `Maximum comfort seats ${plural(mMax.assigned - mMin.assigned, 'more guest', 'more guests')}; seating everyone comes before stability.`;
  } else if (mMin.assigned > mMax.assigned) why = `Minimum disruption seats ${plural(mMin.assigned - mMax.assigned, 'more guest', 'more guests')}.`;
  else {
    const extraMoves = maxC.changes.relocated.length - minD.changes.relocated.length;
    const warmer = mMax.elders.warm - mMin.elders.warm;
    const split = mMin.families.together - mMax.families.together;
    const gain = softScore(minD.result) - softScore(maxC.result) + warmer;
    const effects = [
      warmer > 0 ? `warms ${plural(warmer, 'more elder')}` : '',
      split > 0 ? `splits ${plural(split, 'more family', 'more families')}` : split < 0 ? `keeps ${plural(-split, 'more family', 'more families')} together` : '',
    ].filter(Boolean);
    const comfort = effects.length ? `Maximum comfort ${effects.join(' but ').replace(' but keeps', ' and keeps')}` : 'Maximum comfort meets a few more preferences';
    if (publishable && gain > 0 && gain * 3 >= extraMoves) {
      recommended = 'maxComfort';
      why = `${comfort}, for ${plural(Math.max(0, extraMoves), 'extra move')}.`;
    } else why = `${comfort}${split > 0 && warmer > 0 ? ' and' : ', but'} needs ${plural(Math.max(0, extraMoves), 'extra move')}. On the wedding day, fewer moves win.`;
  }
  if (!publishable) {
    const left = Math.min(minD.result.unseated.length, maxC.result.unseated.length);
    why = `Neither option can be published yet: ${plural(left, 'guest has', 'guests have')} no seat. ${chair ? 'Add a row or reopen chairs' : 'Open another table or add seats'}, then preview again.`;
  }

  let fresh: RepairPlan['fresh'];
  if (opts.compareFresh) {
    const f = run({ ...newInput, previous: undefined, settings: { ...newInput.settings, mode: 'fresh' } });
    fresh = { moved: Object.keys(baseline).filter((id) => id in f.assignment && f.assignment[id] !== baseline[id]).length, ms: f.meta.computeMs };
  }
  return { options: [minD, maxC], recommended, why, identical: same, publishable, fresh };
}
