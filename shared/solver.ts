/**
 * Shaadi Seating Solver — optimisation engine (v2).
 *
 * Objective tiers (weights are separated by orders of magnitude so a lower tier can never
 * outweigh a higher one in practice):
 *   1. Mandatory feasibility (HARD = 100 000): capacity, wheelchair spaces at VERIFIED accessible
 *      tables, keep-apart, locks (pins), mandatory together / warm / near-stage rules.
 *   2. Seat everyone (UNSEATED = 40 000 per guest, more for wheelchair users and elders) and declared comfort wishes (warm 600, stage 400).
 *   3. Stability in repair mode (minDisruption: 250 per moved guest; maxComfort: 12).
 *   4. Preferences: soft together/apart 300, families together (distance-aware), elders out of
 *      draughty zones, VIPs near the stage.
 *
 * The search may pass through infeasible states. The final assignment is checked by the
 * independent validator (shared/validate.ts); any guest involved in a remaining hard violation is
 * unseated and re-placed, so the returned plan is always valid — possibly incomplete, and then
 * the report says why.
 */
import type { Constraint, Issue, SolveInput, SolveMode, SolveResult, Table } from './types';
import { SOLVER_VERSION, priorityOf } from './types';
import { activeRules, diagnose } from './diagnose';
import { validateAssignment } from './validate';
import { effectiveTables, isVerifiedAccessible, tableXY, wheelchairSpacesOf, CELL_W, generateHall as genHall } from './venue';
import { attendingGuests as attending, familyKey, isWheelchair, seatUnitsOf } from './units';
import { inputHash } from './hash';
import { isChairMode } from './chairs';
import { searchChairs } from './chair-solver';

export const generateHall = genHall;
export const attendingGuests = attending;

const HARD = 100_000;
const UNSEATED_COST = 40_000;
// Who keeps a seat when the venue is short. A wheelchair user takes two seat units, so with equal
// costs the search would always drop them first. Leaving one out costs more than leaving out two
// other guests, but still less than HARD, so a mandatory rule is never broken to seat someone.
const UNSEATED_WHEELCHAIR_EXTRA = 45_000;
const UNSEATED_ELDER_EXTRA = 5_000;

const W = {
  warmHardMiss: HARD,
  warmSoftDraughty: 600,
  warmSoftNormal: 150,
  stageSoft: 400,
  pinSoft: 200,
  apartSoft: 300,
  togetherSoft: 300,
  elderDraughty: 60,
  elderNormal: 15,
  vipNotNearStage: 10,
  familyPerGuest: 60,
  familyDistance: 0.25, // extra per table-width of distance between split family members
};

const MOVED: Record<SolveMode, number> = { fresh: 0, maxComfort: 12, minDisruption: 250 };
// "Maximum comfort" must be willing to move an elder (and swap someone out) to reach a warm table.
const ELDER_WARMTH: Record<SolveMode, number> = { fresh: 1, maxComfort: 7, minDisruption: 1 };

interface Pair {
  j: number;
  w: number;
  apart: boolean; // true: penalty if same table; false: penalty if apart (scaled by distance)
  dist: boolean; // scale the "apart" penalty by table distance
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * @param start optional starting assignment for a repair (defaults to `input.previous`). Stability is
 *   always measured against `input.previous`, never against `start`.
 */
export function solve(input: SolveInput, start?: Record<string, string>): SolveResult {
  const t0 = Date.now();
  const { settings } = input;
  const mode: SolveMode = input.previous ? (settings.mode && settings.mode !== 'fresh' ? settings.mode : 'maxComfort') : 'fresh';
  const deadline = t0 + Math.max(100, settings.maxMs ?? 8000);
  if (isChairMode(input)) {
    const r = searchChairs(input, mode, deadline, mulberry32(settings.seed || 1), start);
    return finish(input, mode, t0, r);
  }
  const tables: Table[] = effectiveTables(input.tables, input.venue);
  const guests = attending(input.guests, settings.includeMaybe);
  const rules = activeRules(input);
  const dx = diagnose(input);
  const n = guests.length;
  const m = tables.length;
  const U = m;
  const rand = mulberry32(settings.seed || 1);

  const gIndex = new Map(guests.map((g, i) => [g.id, i]));
  const tIndex = new Map(tables.map((t, i) => [t.id, i]));
  const seats = guests.map((g) => seatUnitsOf(g, settings));
  const wheel = guests.map((g) => (isWheelchair(g) ? 1 : 0));
  const cap = tables.map((t) => Math.max(0, t.capacity));
  const wcap = tables.map((t) => (isVerifiedAccessible(t) ? wheelchairSpacesOf(t) : 0));
  const maxTableCap = Math.max(1, ...cap);

  // table distance matrix in table-widths; unseated is "far"
  const tdist = new Float32Array((m + 1) * (m + 1));
  const xy = tables.map(tableXY);
  for (let a = 0; a <= m; a++)
    for (let b = 0; b <= m; b++)
      tdist[a * (m + 1) + b] = a === U || b === U ? 4 : Math.min(4, Math.hypot(xy[a].x - xy[b].x, xy[a].y - xy[b].y) / CELL_W);

  // ---------- rules -> unary and pairwise terms ----------
  const pairs: Pair[][] = Array.from({ length: n }, () => []);
  const warmHard = new Array<boolean>(n).fill(false);
  const warmSoft = new Array<boolean>(n).fill(false);
  const stageHard = new Array<boolean>(n).fill(false);
  const stageSoft = new Array<boolean>(n).fill(false);
  const pinHard = new Map<number, Set<number>>();
  const pinSoft = new Map<number, number>();
  const addPair = (i: number, j: number, w: number, apart: boolean, d = false) => {
    pairs[i].push({ j, w, apart, dist: d });
    pairs[j].push({ j: i, w, apart, dist: d });
  };
  for (const c of rules as Constraint[]) {
    const hard = priorityOf(c) === 'hard';
    if (c.type === 'apart' || c.type === 'together') {
      const i = gIndex.get(c.a)!;
      const j = gIndex.get(c.b)!;
      if (c.type === 'apart') addPair(i, j, hard ? HARD : W.apartSoft, true);
      else addPair(i, j, hard ? HARD : W.togetherSoft, false);
    } else {
      const i = gIndex.get(c.guest)!;
      if (c.type === 'warm') (hard ? warmHard : warmSoft)[i] = true;
      else if (c.type === 'nearStage') (hard ? stageHard : stageSoft)[i] = true;
      else {
        const t = tIndex.get(c.table);
        if (hard) {
          if (!pinHard.has(i)) pinHard.set(i, new Set());
          if (t !== undefined) pinHard.get(i)!.add(t);
        } else if (t !== undefined) pinSoft.set(i, t);
      }
    }
  }

  const families = new Map<string, number[]>();
  guests.forEach((g, i) => {
    const k = familyKey(g);
    if (!families.has(k)) families.set(k, []);
    families.get(k)!.push(i);
  });
  if (settings.keepFamiliesTogether) {
    for (const members of families.values()) {
      if (members.length < 2) continue;
      const w = W.familyPerGuest / Math.min(members.length - 1, Math.max(1, maxTableCap - 1));
      for (let x = 0; x < members.length; x++)
        for (let y = x + 1; y < members.length; y++) addPair(members[x], members[y], w, false, true);
    }
  }

  // ---------- unary cost matrix ----------
  const prevIdx = new Int32Array(n).fill(-1);
  if (input.previous) {
    guests.forEach((g, i) => {
      const tid = input.previous![g.id];
      const ti = tid !== undefined ? tIndex.get(tid) : undefined;
      if (ti !== undefined) prevIdx[i] = ti;
    });
  }
  const movedW = MOVED[mode];
  const elderW = ELDER_WARMTH[mode];
  const wasSeated = (i: number) => !!input.previous && input.previous[guests[i].id] !== undefined;

  const unary = new Float64Array(n * (m + 1));
  for (let i = 0; i < n; i++) {
    const g = guests[i];
    const elder = g.tags.includes('elder');
    const vip = g.tags.includes('vip');
    for (let t = 0; t < m; t++) {
      const tb = tables[t];
      let c = 0;
      if (wheel[i] && !isVerifiedAccessible(tb)) c += HARD;
      const pins = pinHard.get(i);
      if (pins && !pins.has(t)) c += HARD;
      if (pinSoft.has(i) && pinSoft.get(i) !== t) c += W.pinSoft;
      if (warmHard[i] && tb.zone !== 'warm') c += HARD;
      if (warmSoft[i]) c += tb.zone === 'draughty' ? W.warmSoftDraughty : tb.zone === 'normal' ? W.warmSoftNormal : 0;
      if (stageHard[i] && !tb.nearStage) c += HARD;
      if (stageSoft[i] && !tb.nearStage) c += W.stageSoft;
      if (elder) c += elderW * (tb.zone === 'draughty' ? W.elderDraughty : tb.zone === 'normal' ? W.elderNormal : 0);
      if (vip && !tb.nearStage) c += W.vipNotNearStage;
      if (movedW && wasSeated(i) && prevIdx[i] !== t) c += movedW;
      unary[i * (m + 1) + t] = c;
    }
    unary[i * (m + 1) + U] = UNSEATED_COST + (wheel[i] ? UNSEATED_WHEELCHAIR_EXTRA : 0) + (elder ? UNSEATED_ELDER_EXTRA : 0) + (movedW && wasSeated(i) ? movedW : 0);
  }

  // ---------- state ----------
  const a = new Int32Array(n).fill(U);
  const load = new Float64Array(m + 1);
  const wload = new Float64Array(m + 1);
  const over = (t: number, l: number, wl: number) =>
    t === U ? 0 : (Math.max(0, l - cap[t]) + Math.max(0, wl - wcap[t])) * HARD;

  function pairCost(p: Pair, ti: number, tj: number): number {
    const same = ti !== U && ti === tj;
    if (p.apart) return same ? p.w : 0;
    if (same) return 0;
    return p.dist ? p.w * (1 + W.familyDistance * tdist[ti * (m + 1) + tj]) : p.w;
  }

  function moveDelta(i: number, to: number): number {
    const from = a[i];
    if (from === to) return 0;
    const s = seats[i];
    const w = wheel[i];
    let d = unary[i * (m + 1) + to] - unary[i * (m + 1) + from];
    if (from !== U) d += over(from, load[from] - s, wload[from] - w) - over(from, load[from], wload[from]);
    if (to !== U) d += over(to, load[to] + s, wload[to] + w) - over(to, load[to], wload[to]);
    const list = pairs[i];
    for (let k = 0; k < list.length; k++) {
      const p = list[k];
      const tj = a[p.j];
      d += pairCost(p, to, tj) - pairCost(p, from, tj);
    }
    return d;
  }

  function apply(i: number, to: number) {
    const from = a[i];
    load[from] -= seats[i];
    wload[from] -= wheel[i];
    load[to] += seats[i];
    wload[to] += wheel[i];
    a[i] = to;
  }

  function totalCost(): number {
    let c = 0;
    for (let i = 0; i < n; i++) {
      c += unary[i * (m + 1) + a[i]];
      for (const p of pairs[i]) if (p.j > i) c += pairCost(p, a[i], a[p.j]);
    }
    for (let t = 0; t < m; t++) c += over(t, load[t], wload[t]);
    return c;
  }

  const occupantsOf = (t: number) => {
    const out: number[] = [];
    for (let x = 0; x < n; x++) if (a[x] === t) out.push(x);
    return out;
  };

  // ---------- 1. initial placement ----------
  for (let i = 0; i < n; i++) {
    const from = start ? tIndex.get(start[guests[i].id]) ?? -1 : prevIdx[i];
    if (from >= 0) apply(i, from);
  }

  const familySize = (i: number) => families.get(familyKey(guests[i]))!.length;
  const difficulty = (i: number) =>
    (wheel[i] ? 1000 : 0) + (pinHard.has(i) ? 900 : 0) + (pairs[i].some((p) => p.w >= HARD) ? 500 : 0) + (warmHard[i] || stageHard[i] ? 400 : 0) + (guests[i].tags.includes('elder') ? 200 : 0) + familySize(i);
  const order = Array.from({ length: n }, (_, i) => i)
    .filter((i) => a[i] === U)
    .sort((x, y) => difficulty(y) - difficulty(x) || guests[x].family.localeCompare(guests[y].family) || x - y);
  const placeBest = (i: number) => {
    let best = U;
    let bestD = 0;
    for (let t = 0; t < m; t++) {
      const d = moveDelta(i, t);
      if (d < bestD) {
        bestD = d;
        best = t;
      }
    }
    if (best !== U) apply(i, best);
  };
  for (const i of order) placeBest(i);

  // ---------- 2. simulated annealing ----------
  let cost = totalCost();
  let bestCost = cost;
  let bestA = Int32Array.from(a);
  let iterations = 0;
  let timedOut = false;

  const blockFamilies = settings.keepFamiliesTogether ? [...families.values()].filter((f) => f.length >= 2 && maxTableCap > 1) : [];
  const effortScale = mode === 'minDisruption' ? 0.5 : 1;
  const T0 = mode === 'minDisruption' || start ? 8 : 60;
  const T1 = 0.3;

  if (n > 1 && m > 0) {
    const iters = Math.round(Math.max(30_000, n * 700) * Math.max(0.1, settings.effort) * effortScale);
    for (let it = 0; it < iters; it++) {
      if ((it & 1023) === 0 && Date.now() > deadline) {
        timedOut = true;
        break;
      }
      iterations++;
      const T = T0 * Math.pow(T1 / T0, it / iters);
      const i = Math.floor(rand() * n);
      const r0 = rand();
      if (blockFamilies.length && r0 < 0.08) {
        const fam = blockFamilies[Math.floor(rand() * blockFamilies.length)];
        const target = rand() < 0.5 ? a[fam[Math.floor(rand() * fam.length)]] : Math.floor(rand() * m);
        if (target === U) continue;
        const famSet = new Set(fam);
        const atTarget = fam.filter((x) => a[x] === target).length;
        const movers = fam.filter((x) => a[x] !== target);
        for (let k = movers.length - 1; k > 0; k--) {
          const r = Math.floor(rand() * (k + 1));
          [movers[k], movers[r]] = [movers[r], movers[k]];
        }
        movers.length = Math.min(movers.length, Math.max(0, cap[target] - atTarget));
        if (!movers.length) continue;
        const occupants = occupantsOf(target).filter((x) => !famSet.has(x));
        const log: Array<[number, number]> = [];
        let d = 0;
        for (const mv of movers) {
          const from = a[mv];
          d += moveDelta(mv, target);
          log.push([mv, from]);
          apply(mv, target);
          if (load[target] > cap[target] && occupants.length) {
            const out = occupants.splice(Math.floor(rand() * occupants.length), 1)[0];
            d += moveDelta(out, from);
            log.push([out, target]);
            apply(out, from);
          }
        }
        if (d <= 0 || rand() < Math.exp(-d / T)) cost += d;
        else for (let k = log.length - 1; k >= 0; k--) apply(log[k][0], log[k][1]);
      } else if (r0 < 0.55) {
        const to = rand() < 0.01 ? U : Math.floor(rand() * m);
        const d = moveDelta(i, to);
        if (d <= 0 || rand() < Math.exp(-d / T)) {
          apply(i, to);
          cost += d;
        }
      } else {
        const j = Math.floor(rand() * n);
        const ti = a[i];
        const tj = a[j];
        if (ti === tj) continue;
        const d1 = moveDelta(i, tj);
        apply(i, tj);
        const d2 = moveDelta(j, ti);
        apply(j, ti);
        const d = d1 + d2;
        if (d <= 0 || rand() < Math.exp(-d / T)) cost += d;
        else {
          apply(j, tj);
          apply(i, ti);
        }
      }
      if (cost < bestCost - 1e-9) {
        bestCost = cost;
        bestA = Int32Array.from(a);
      }
    }
    load.fill(0);
    wload.fill(0);
    for (let i = 0; i < n; i++) {
      a[i] = bestA[i];
      load[a[i]] += seats[i];
      wload[a[i]] += wheel[i];
    }
  }

  // ---------- 3. local-search polish (move, evict, regroup) ----------
  function tryEvictMove(i: number, t: number, keep?: Set<number>): boolean {
    const from = a[i];
    if (from === t || t === U) return false;
    const log: Array<[number, number]> = [];
    let d = moveDelta(i, t);
    log.push([i, from]);
    apply(i, t);
    let guard = 0;
    while ((load[t] > cap[t] || wload[t] > wcap[t]) && guard++ < 4) {
      let bestJ = -1;
      let bestTo = from;
      let bestD = Infinity;
      for (const j of occupantsOf(t)) {
        if (j === i || keep?.has(j)) continue;
        if (wload[t] > wcap[t] && !wheel[j] && load[t] <= cap[t]) continue;
        // displaced guest goes to their best other table (not necessarily where i came from)
        for (let dest = 0; dest <= m; dest++) {
          if (dest === t) continue;
          const dj = moveDelta(j, dest);
          if (dj < bestD) {
            bestD = dj;
            bestJ = j;
            bestTo = dest;
          }
        }
      }
      if (bestJ < 0) break;
      d += bestD;
      log.push([bestJ, t]);
      apply(bestJ, bestTo);
    }
    if (d < -1e-9) return true;
    for (let k = log.length - 1; k >= 0; k--) apply(log[k][0], log[k][1]);
    return false;
  }

  for (let round = 0; round < 4 && Date.now() <= deadline + 2000; round++) {
    let improved = false;
    for (let i = 0; i < n; i++) {
      let best = a[i];
      let bestD = -1e-9;
      for (let t = 0; t <= m; t++) {
        const d = moveDelta(i, t);
        if (d < bestD) {
          bestD = d;
          best = t;
        }
      }
      if (best !== a[i]) {
        apply(i, best);
        improved = true;
      }
    }
    for (let i = 0; i < n; i++) {
      const here = unary[i * (m + 1) + a[i]];
      const lonely = pairs[i].some((p) => !p.apart && a[p.j] !== a[i]);
      if (here <= (movedW && prevIdx[i] >= 0 && a[i] !== prevIdx[i] ? movedW : 0) && !lonely && a[i] !== U) continue;
      for (let t = 0; t < m; t++) {
        if (unary[i * (m + 1) + t] >= HARD) continue;
        if (tryEvictMove(i, t)) {
          improved = true;
          break;
        }
      }
    }
    for (const fam of blockFamilies) {
      if (fam.length > maxTableCap) continue;
      if (new Set(fam.map((x) => a[x])).size <= 1) continue;
      const famSet = new Set(fam);
      for (let t = 0; t < m; t++) {
        const log: Array<[number, number]> = [];
        let d = 0;
        for (const x of fam) {
          if (a[x] === t) continue;
          const from = a[x];
          d += moveDelta(x, t);
          log.push([x, from]);
          apply(x, t);
          let guard = 0;
          while ((load[t] > cap[t] || wload[t] > wcap[t]) && guard++ < 4) {
            let bestJ = -1;
            let bestD = Infinity;
            for (const j of occupantsOf(t)) {
              if (famSet.has(j)) continue;
              const dj = moveDelta(j, from);
              if (dj < bestD) {
                bestD = dj;
                bestJ = j;
              }
            }
            if (bestJ < 0) break;
            d += bestD;
            log.push([bestJ, t]);
            apply(bestJ, from);
          }
        }
        if (d < -1e-9) {
          improved = true;
          break;
        }
        for (let k = log.length - 1; k >= 0; k--) apply(log[k][0], log[k][1]);
      }
    }
    if (!improved) break;
  }

  // ---------- 4. validator-driven repair: the returned plan must be valid ----------
  const toAssignment = () => {
    const out: Record<string, string> = {};
    for (let i = 0; i < n; i++) if (a[i] !== U) out[guests[i].id] = tables[a[i]].id;
    return out;
  };
  let report = validateAssignment(input, toAssignment(), { diagnosis: dx });
  for (let round = 0; round < 12 && !report.valid; round++) {
    const evict = new Set<number>();
    for (const v of report.hard) {
      const gs = (v.guests ?? []).map((id) => gIndex.get(id)).filter((x): x is number => x !== undefined && a[x] !== U);
      if (gs.length) {
        // unseat the one whose removal costs least (prefer not to unseat wheelchair users / pinned guests)
        gs.sort((x, y) => wheel[x] - wheel[y] || (pinHard.has(x) ? 1 : 0) - (pinHard.has(y) ? 1 : 0));
        evict.add(gs[gs.length > 1 ? 1 : 0]);
      } else if (v.tables?.length) {
        const t = tIndex.get(v.tables[0]);
        if (t === undefined) continue;
        const occ = occupantsOf(t).sort((x, y) => wheel[x] - wheel[y]);
        if (v.code === 'WHEELCHAIR_SPACES') {
          const w = occ.filter((x) => wheel[x]);
          if (w.length) evict.add(w[w.length - 1]);
        } else if (occ.length) evict.add(occ[occ.length - 1]);
      }
    }
    if (!evict.size) break;
    for (const i of evict) apply(i, U);
    // try to re-seat anyone unseated without breaking a hard rule
    for (let i = 0; i < n; i++) {
      if (a[i] !== U) continue;
      let best = U;
      let bestD = -1e-9;
      for (let t = 0; t < m; t++) {
        const d = moveDelta(i, t);
        if (d < bestD && unary[i * (m + 1) + t] < HARD) {
          bestD = d;
          best = t;
        }
      }
      if (best !== U && bestD < -UNSEATED_COST / 2) apply(i, best);
    }
    report = validateAssignment(input, toAssignment(), { diagnosis: dx });
  }
  // Last resort: if hard violations remain, unseat everybody involved (never return an invalid plan).
  // Unseating can expose a new violation (e.g. the partner of a must-sit-together pair), so loop.
  for (let guard = 0; guard <= n && !report.valid; guard++) {
    for (const v of report.hard)
      for (const id of v.guests ?? []) {
        const i = gIndex.get(id);
        if (i !== undefined) apply(i, U);
      }
    for (const v of report.hard)
      for (const tid of v.tables ?? []) {
        const t = tIndex.get(tid);
        if (t === undefined) continue;
        while (load[t] > cap[t] || wload[t] > wcap[t]) {
          const occ = occupantsOf(t);
          if (!occ.length) break;
          apply(occ[occ.length - 1], U);
        }
      }
    report = validateAssignment(input, toAssignment(), { diagnosis: dx });
  }

  return finish(input, mode, t0, { assignment: toAssignment(), report, iterations, timedOut, score: Math.round(totalCost()) });
}

/** Wraps a search outcome in the result format shared by both modes. */
function finish(input: SolveInput, mode: SolveMode, t0: number, r: { assignment: Record<string, string>; report: ReturnType<typeof validateAssignment>; iterations: number; timedOut: boolean; score: number }): SolveResult {
  const { assignment, report } = r;
  const guests = attending(input.guests, input.settings.includeMaybe);
  const computeMs = Date.now() - t0;
  const status = r.timedOut && report.status !== 'FEASIBLE_COMPLETE' ? 'TIMEOUT' : report.status;
  return {
    status,
    assignment,
    unseated: guests.filter((g) => assignment[g.id] === undefined).map((g) => g.id),
    report: { ...report, status },
    meta: {
      engine: 'browser',
      solverVersion: SOLVER_VERSION,
      inputHash: inputHash(input),
      seed: input.settings.seed,
      mode,
      computeMs,
      timedOut: r.timedOut,
      iterations: r.iterations,
    },
    score: r.score,
    moved: input.previous ? guests.filter((g) => input.previous![g.id] !== undefined && assignment[g.id] !== input.previous![g.id]).map((g) => g.id) : [],
    ...legacy(report, computeMs),
  };
}

/** v1 fields derived from the v2 report so older UI/saved data keep working. */
function legacy(report: ReturnType<typeof validateAssignment>, ms: number) {
  const m = report.metrics;
  const issues: Issue[] = [];
  if (report.unseated.length) {
    const proven = report.unseated.filter((u) => u.proven).length;
    issues.push({
      severity: 'hard',
      message: `${report.unseated.length} guest(s) could not be seated${proven ? ` (${proven} proven: ${report.unseated.find((u) => u.proven)!.reason})` : ' — not proven impossible'}.`,
    });
  }
  for (const v of report.hard) issues.push({ severity: 'hard', message: v.message });
  for (const v of report.contradictions) issues.push({ severity: 'hard', message: v.message });
  for (const v of report.soft) issues.push({ severity: 'soft', message: v.message });
  return {
    issues,
    hardViolations: report.hard.length,
    stats: {
      seatedGuests: m.assigned,
      seatsUsed: m.seatUnitsUsed,
      seatsAvailable: m.seatUnitsAvailable,
      familiesTogether: m.families.together,
      familiesTotal: m.families.total,
      eldersWarm: m.elders.warm,
      eldersTotal: m.elders.total,
      ms,
    },
  };
}
