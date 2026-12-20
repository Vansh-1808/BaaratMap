/**
 * Chair Mode optimizer. Same stages and cost tiers as the table solver (solver.ts): greedy placement,
 * simulated annealing, polish, then repair driven by the independent validator.
 *
 * What differs from "one-seat tables":
 *   - families are placed as blocks (a run in one row, or two to four short runs behind each other) and
 *     scored by how many separate groups they end up in, not by whether they share a seat;
 *   - keep-apart is a distance (rows or chair-widths), not "a different table";
 *   - a wheelchair user takes the space plus the clear chairs beside it, as one unit;
 *   - the only moves tried are ones that keep every chair rule, so no chair is ever double-booked.
 * Cost changes look at the moved guests' neighbours and groups only. There is no chair-by-chair matrix,
 * so work grows with the number of guests, not with the square of the number of chairs.
 */
import type { Constraint, SolveInput, SolveMode } from './types';
import { priorityOf } from './types';
import { activeRules, diagnose, UnionFind } from './diagnose';
import { validateAssignment } from './validate';
import { chairGrid, CHAIR_W, farEnough, footprint } from './chairs';
import { comfortOf, isVerifiedAccessible } from './venue';
import { attendingGuests, familyKey, isWheelchair, seatUnitsOf } from './units';

const HARD = 100_000;
const UNSEATED = 40_000;
const W = {
  warmDraughty: 600,
  warmNormal: 150,
  stageSoft: 400,
  pinSoft: 200,
  apartSoft: 300,
  togetherSoft: 300,
  elderDraughty: 60,
  elderNormal: 15,
  elderFromAisle: 3, // per chair to climb past, up to 4
  vipFar: 10,
  vipRow: 2,
  familySplit: 90, // per extra group
  familySpread: 2, // per row of spread, and a quarter of it per chair-width
  access: 8, // keep wheelchair spaces free when another chair is as good
  row: 0.2, // fill from the front, so spare chairs stay at the back for late guests
};
const MOVED: Record<SolveMode, number> = { fresh: 0, maxComfort: 12, minDisruption: 250 };
const ELDER_WARMTH: Record<SolveMode, number> = { fresh: 1, maxComfort: 7, minDisruption: 1 };

export interface ChairSearch {
  assignment: Record<string, string>;
  report: ReturnType<typeof validateAssignment>;
  iterations: number;
  timedOut: boolean;
  score: number;
}

export function searchChairs(input: SolveInput, mode: SolveMode, deadline: number, rand: () => number, start?: Record<string, string>): ChairSearch {
  const { settings } = input;
  const layout = input.seating!.chairs!;
  const { chairs, byId: chairIx } = chairGrid(layout);
  const per = layout.perRow;
  const m = chairs.length;
  const guests = attendingGuests(input.guests, settings.includeMaybe);
  const n = guests.length;
  const dx = diagnose(input);
  const gIx = new Map(guests.map((g, i) => [g.id, i]));
  const span = guests.map((g) => seatUnitsOf(g, settings));
  const wheel = guests.map(isWheelchair);
  const elder = guests.map((g) => g.tags.includes('elder'));
  const vip = guests.map((g) => g.tags.includes('vip'));

  const zone = chairs.map((c) => (input.venue ? comfortOf(c, input.venue).zone : 'normal'));
  const open = chairs.map((c) => c.active !== false);
  const access = chairs.map(isVerifiedAccessible);
  const fromAisle = chairs.map((c) => Math.min(4, c.col - c.secStart, c.secEnd - c.col));

  // ---------- rules ----------
  const warmHard = new Uint8Array(n);
  const warmSoft = new Uint8Array(n);
  const stageHard = new Uint8Array(n);
  const stageSoft = new Uint8Array(n);
  const pin = new Map<number, number>(); // chair index, or -1 when it can never be met
  const pinSoft = new Map<number, number>();
  const apart: Array<Array<{ j: number; w: number }>> = Array.from({ length: n }, () => []);
  const groups: Array<{ members: number[]; w: number; hard: boolean; spread: number }> = [];
  const groupsOf: number[][] = Array.from({ length: n }, () => []);
  const addGroup = (members: number[], w: number, hard: boolean, spread: number) => {
    for (const i of members) groupsOf[i].push(groups.length);
    groups.push({ members, w, hard, spread });
  };
  const rules = activeRules(input) as Constraint[];
  for (const hard of [true, false]) {
    const uf = new UnionFind();
    const ids = new Set<string>();
    for (const c of rules)
      if (c.type === 'together' && (priorityOf(c) === 'hard') === hard) {
        uf.union(c.a, c.b);
        ids.add(c.a).add(c.b);
      }
    const by = new Map<string, number[]>();
    for (const id of ids) by.set(uf.find(id), [...(by.get(uf.find(id)) ?? []), gIx.get(id)!]);
    for (const g of by.values()) addGroup(g, hard ? HARD : W.togetherSoft, hard, 4);
  }
  for (const c of rules) {
    const hard = priorityOf(c) === 'hard';
    if (c.type === 'apart') {
      const [i, j] = [gIx.get(c.a)!, gIx.get(c.b)!];
      apart[i].push({ j, w: hard ? HARD : W.apartSoft });
      apart[j].push({ j: i, w: hard ? HARD : W.apartSoft });
    } else if (c.type === 'warm') (hard ? warmHard : warmSoft)[gIx.get(c.guest)!] = 1;
    else if (c.type === 'nearStage') (hard ? stageHard : stageSoft)[gIx.get(c.guest)!] = 1;
    else if (c.type === 'pin') {
      const i = gIx.get(c.guest)!;
      const t = chairIx.get(c.table) ?? -1;
      if (hard) pin.set(i, pin.has(i) && pin.get(i) !== t ? -1 : t);
      else pinSoft.set(i, t);
    }
  }
  const families = new Map<string, number[]>();
  guests.forEach((g, i) => families.set(familyKey(g), [...(families.get(familyKey(g)) ?? []), i]));
  const famGroups: number[] = [];
  if (settings.keepFamiliesTogether)
    for (const f of families.values())
      if (f.length > 1) {
        famGroups.push(groups.length);
        addGroup(f, W.familySplit, false, W.familySpread);
      }

  // ---------- where a guest may sit ----------
  const heldFor = new Map<number, number>(); // chairs under a lock belong to that guest
  for (const [i, t] of pin) {
    const f = t >= 0 ? footprint(chairs[t], span[i]) : null;
    if (f) for (let k = f.from; k <= f.to; k++) heldFor.set(chairs[t].row * per + k, i);
  }
  /** First chair index of the footprint, or -1 if this guest may not sit here (ignoring who is there now). */
  const spot = (i: number, t: number): number => {
    if (pin.has(i) && pin.get(i) !== t) return -1;
    if (wheel[i] && !access[t]) return -1;
    if (warmHard[i] && zone[t] !== 'warm') return -1;
    if (stageHard[i] && !chairs[t].nearStage) return -1;
    const f = span[i] === 1 ? null : footprint(chairs[t], span[i]);
    if (span[i] > 1 && !f) return -1;
    const s = f ? chairs[t].row * per + f.from : t;
    for (let k = s; k < s + span[i]; k++) {
      if (!open[k]) return -1;
      const owner = heldFor.get(k);
      if (owner === undefined ? chairs[k].reserved : owner !== i) return -1;
    }
    return s;
  };

  const prev = new Int32Array(n).fill(-1);
  const wasSeated = new Uint8Array(n);
  if (input.previous)
    guests.forEach((g, i) => {
      const p = input.previous![g.id];
      if (p === undefined) return;
      wasSeated[i] = 1;
      prev[i] = chairIx.get(p) ?? -1;
    });
  const movedW = MOVED[mode];
  const elderW = ELDER_WARMTH[mode];
  const unary = (i: number, t: number): number => {
    let c = 0;
    if (t < 0) c = UNSEATED + (wheel[i] ? 45_000 : 0) + (elder[i] ? 5_000 : 0);
    else {
      const ch = chairs[t];
      const z = zone[t];
      c += ch.row * W.row;
      if (elder[i]) c += elderW * (z === 'draughty' ? W.elderDraughty : z === 'normal' ? W.elderNormal : 0) + fromAisle[t] * W.elderFromAisle;
      if (warmSoft[i]) c += z === 'draughty' ? W.warmDraughty : z === 'normal' ? W.warmNormal : 0;
      if (stageSoft[i] && !ch.nearStage) c += W.stageSoft;
      if (vip[i]) c += (ch.nearStage ? 0 : W.vipFar) + Math.min(ch.row, 10) * W.vipRow;
      if (pinSoft.has(i) && pinSoft.get(i) !== t) c += W.pinSoft;
      if (access[t] && !wheel[i]) c += W.access;
    }
    if (movedW && wasSeated[i] && prev[i] !== t) c += movedW;
    return c;
  };

  // ---------- state ----------
  const a = new Int32Array(n).fill(-1); // chair index per guest
  const base = new Int32Array(n).fill(-1); // first chair of the footprint
  const occ = new Int32Array(m).fill(-1); // guest per chair, clearance included
  const clear = (i: number) => {
    if (a[i] < 0) return;
    for (let k = base[i]; k < base[i] + span[i]; k++) if (occ[k] === i) occ[k] = -1;
    a[i] = base[i] = -1;
  };
  const put = (i: number, t: number) => {
    if (t < 0) return;
    const s = spot(i, t);
    a[i] = t;
    base[i] = s;
    for (let k = s; k < s + span[i]; k++) occ[k] = i;
  };

  const inGroup = new Int32Array(n);
  const seen = new Int32Array(n);
  let stamp = 0;
  const stack: number[] = [];
  /** Flood-fills through neighbouring chairs, so the cost is linear in the size of the group. */
  function groupParts(g: number): number {
    const { members } = groups[g];
    stamp++;
    let parts = 0;
    for (const i of members) inGroup[i] = stamp;
    for (const s of members) {
      if (a[s] < 0 || seen[s] === stamp) continue;
      parts++;
      seen[s] = stamp;
      stack.push(s);
      while (stack.length) {
        const i = stack.pop()!;
        const c = chairs[a[i]];
        const lo = base[i];
        const hi = lo + span[i] - 1;
        const look = (k: number) => {
          const j = occ[k];
          if (j >= 0 && inGroup[j] === stamp && seen[j] !== stamp) {
            seen[j] = stamp;
            stack.push(j);
          }
        };
        if (chairs[lo].col > c.secStart) look(lo - 1);
        if (chairs[hi].col < c.secEnd) look(hi + 1);
        for (let k = lo; k <= hi; k++) {
          if (k >= per) look(k - per);
          if (k + per < m) look(k + per);
        }
      }
    }
    return parts;
  }
  function groupCost(g: number): number {
    const { members, w, hard, spread } = groups[g];
    let parts = groupParts(g);
    if (!parts) return 0;
    let r0 = Infinity, r1 = -Infinity, x0 = Infinity, x1 = -Infinity, out = 0;
    for (const i of members) {
      if (a[i] < 0) {
        out = 1;
        continue;
      }
      const c = chairs[a[i]];
      r0 = Math.min(r0, c.row);
      r1 = Math.max(r1, c.row);
      x0 = Math.min(x0, c.x!);
      x1 = Math.max(x1, c.x!);
    }
    if (hard) parts += out; // one seated without the other breaks a must-sit-together rule
    return parts > 1 ? w * (parts - 1) + spread * Math.min(30, r1 - r0 + (0.25 * (x1 - x0)) / CHAIR_W) : 0;
  }
  const apartCost = (i: number) => {
    let c = 0;
    for (const p of apart[i]) if (a[i] >= 0 && a[p.j] >= 0 && !farEnough(chairs[a[i]], chairs[a[p.j]], layout)) c += p.w;
    return c;
  };
  const localCost = (who: number[], gs: Set<number>) => {
    let c = 0;
    for (const i of who) {
      c += unary(i, a[i]);
      // a rule between two moving guests is counted from both sides, before and after alike
      for (const p of apart[i]) if (a[i] >= 0 && a[p.j] >= 0 && !farEnough(chairs[a[i]], chairs[a[p.j]], layout)) c += who.includes(p.j) ? p.w / 2 : p.w;
    }
    for (const g of gs) c += groupCost(g);
    return c;
  };
  const totalCost = () => {
    let c = 0;
    for (let i = 0; i < n; i++) c += unary(i, a[i]) + apartCost(i) / 2;
    for (let g = 0; g < groups.length; g++) c += groupCost(g);
    return c;
  };

  let cost = 0;
  /** Move several guests at once if every new chair is allowed and free. Undone unless `accept` agrees. */
  function attempt(who: number[], to: number[], accept: (d: number) => boolean): boolean {
    for (let k = 0; k < who.length; k++) if (to[k] >= 0 && spot(who[k], to[k]) < 0) return false;
    const gs = new Set<number>();
    for (const i of who) for (const g of groupsOf[i]) gs.add(g);
    const before = localCost(who, gs);
    const old = who.map((i) => a[i]);
    for (const i of who) clear(i);
    let ok = true;
    let done = 0;
    for (; done < who.length && ok; done++) {
      if (to[done] < 0) continue;
      const s = spot(who[done], to[done]);
      for (let k = s; k < s + span[who[done]]; k++) if (occ[k] >= 0) ok = false;
      if (ok) put(who[done], to[done]);
    }
    if (ok) {
      const d = localCost(who, gs) - before;
      if (accept(d)) {
        cost += d;
        return true;
      }
    }
    for (const i of who) clear(i);
    who.forEach((i, k) => put(i, old[k]));
    return false;
  }
  /** Seat guest i at chair t; whoever is there takes the chairs i leaves behind, in order. */
  function swapInto(i: number, t: number, accept: (d: number) => boolean): boolean {
    if (a[i] === t) return false;
    const s = spot(i, t);
    if (s < 0) return false;
    const who = [i];
    const to = [t];
    const left: number[] = [];
    if (a[i] >= 0) for (let k = base[i]; k < base[i] + span[i]; k++) if (k < s || k >= s + span[i]) left.push(k);
    for (let k = s; k < s + span[i]; k++) {
      const j = occ[k];
      if (j < 0 || j === i || who.includes(j)) continue;
      who.push(j);
      to.push(span[j] === 1 && left.length ? left.shift()! : span[j] > 1 && a[i] >= 0 && span[i] === span[j] ? a[i] : -1);
    }
    return attempt(who, to, accept);
  }

  // ---------- 1. initial placement ----------
  guests.forEach((g, i) => {
    const t = start ? chairIx.get(start[g.id] ?? '') ?? -1 : prev[i];
    if (t < 0) return;
    const s = spot(i, t);
    if (s < 0) return;
    for (let k = s; k < s + span[i]; k++) if (occ[k] >= 0) return;
    put(i, t);
  });
  for (const [i, t] of pin) if (a[i] < 0 && t >= 0 && spot(i, t) >= 0 && occ[t] < 0) put(i, t);

  const blocked = (i: number, t: number) => apart[i].some((p) => p.w >= HARD && a[p.j] >= 0 && !farEnough(chairs[t], chairs[a[p.j]], layout));
  const isFree = (i: number, t: number) => {
    const s = spot(i, t);
    if (s < 0) return false;
    for (let k = s; k < s + span[i]; k++) if (occ[k] >= 0) return false;
    return !blocked(i, t);
  };
  /** Best free chair for one guest: their own needs first, then as near as possible to seated relatives. */
  const placeOne = (i: number, mates: number[]) => {
    const near = mates.filter((j) => j !== i && a[j] >= 0);
    let best = -1;
    let bestC = Infinity;
    for (let t = 0; t < m; t++) {
      if (occ[t] >= 0 || !isFree(i, t)) continue;
      let c = unary(i, t);
      if (near.length) {
        let d = Infinity;
        for (const j of near) {
          const q = chairs[a[j]];
          d = Math.min(d, Math.abs(q.row - chairs[t].row) * 1.5 + Math.abs(q.x! - chairs[t].x!) / CHAIR_W);
        }
        c += 12 * d;
      }
      if (c < bestC) {
        bestC = c;
        best = t;
      }
    }
    if (best >= 0) put(i, best);
  };
  /** Place a family as one block: a run in a single row, or equal runs directly behind each other. */
  const placeBlock = (members: number[]): boolean => {
    const k = members.length;
    let best: number[] | null = null;
    let bestC = Infinity;
    for (let depth = 1; depth <= 4 && depth <= k; depth++) {
      const w = Math.ceil(k / depth);
      for (let t = 0; t < m; t++) {
        const c = chairs[t];
        if (c.col + w - 1 > c.secEnd || c.row + depth > layout.rows) continue;
        let cost = depth * 1.5;
        const cells: number[] = [];
        for (let x = 0; x < k && cost < bestC; x++) {
          const q = t + Math.floor(x / w) * per + (x % w);
          if (occ[q] >= 0 || !isFree(members[x], q)) cost = Infinity;
          else cost += unary(members[x], q);
          cells.push(q);
        }
        if (cost >= bestC) continue;
        // a single chair left over beside a block is hard to use later
        const gap = (q: number, dir: number, edge: number) => chairs[q].col !== edge && occ[q + dir] < 0 && open[q + dir] && (chairs[q + dir].col === edge || occ[q + 2 * dir] >= 0);
        if (gap(t, -1, c.secStart)) cost += 25;
        if (gap(t + w - 1, 1, c.secEnd)) cost += 25;
        if (cost < bestC) {
          bestC = cost;
          best = cells;
        }
      }
    }
    if (!best) return false;
    members.forEach((i, x) => put(i, best![x]));
    return true;
  };

  // Hard together-groups and families form blocks; the hardest to place go first.
  const uf = new UnionFind();
  for (const g of groups) for (const i of g.members) if (g.hard || famGroups.length) uf.union(String(g.members[0]), String(i));
  const blocks = new Map<string, number[]>();
  for (let i = 0; i < n; i++) if (a[i] < 0) blocks.set(uf.find(String(i)), [...(blocks.get(uf.find(String(i))) ?? []), i]);
  const rank = (b: number[]) =>
    b.reduce((s, i) => s + (wheel[i] ? 1000 : 0) + (warmHard[i] || stageHard[i] ? 400 : 0) + (stageSoft[i] || warmSoft[i] ? 150 : 0) + (vip[i] ? 60 : 0) + (elder[i] ? 20 : 0), 0) + b.length * 10;
  for (const b of [...blocks.values()].sort((x, y) => rank(y) - rank(x) || x[0] - y[0])) {
    // elders at the ends of the run, nearest the aisle
    const el = b.filter((i) => elder[i]);
    const rest = b.filter((i) => !elder[i]);
    const line = [...el.slice(0, Math.ceil(el.length / 2)), ...rest, ...el.slice(Math.ceil(el.length / 2))];
    const anchored = b.length === 1 || b.some((i) => span[i] > 1) || guests.some((_, i) => a[i] >= 0 && uf.find(String(i)) === uf.find(String(b[0])));
    if (!anchored && placeBlock(line)) continue;
    const mates = guests.map((_, i) => i).filter((i) => uf.find(String(i)) === uf.find(String(b[0])));
    for (const i of [...b].sort((x, y) => Number(wheel[y]) - Number(wheel[x]) || span[y] - span[x])) placeOne(i, mates);
  }

  // ---------- 2. simulated annealing ----------
  cost = totalCost();
  let bestCost = cost;
  let bestA = Int32Array.from(a);
  let iterations = 0;
  let timedOut = false;
  const T0 = mode === 'minDisruption' || start ? 8 : 30;
  const T1 = 0.3;
  const restore = (to: Int32Array) => {
    for (let i = 0; i < n; i++) clear(i);
    for (let i = 0; i < n; i++) put(i, to[i]);
  };
  /** A chair touching one of i's relatives. */
  const besideMate = (i: number): number => {
    const gs = groupsOf[i];
    if (!gs.length) return -1;
    const mem = groups[gs[Math.floor(rand() * gs.length)]].members;
    const j = mem[Math.floor(rand() * mem.length)];
    if (j === i || a[j] < 0) return -1;
    const c = chairs[a[j]];
    const r = Math.floor(rand() * 4);
    if (r === 0) return chairs[base[j]].col > c.secStart ? base[j] - 1 : -1;
    if (r === 1) return chairs[base[j] + span[j] - 1].col < c.secEnd ? base[j] + span[j] : -1;
    const t = a[j] + (r === 2 ? -per : per);
    return t >= 0 && t < m ? t : -1;
  };
  if (n > 1 && m > 0) {
    const iters = Math.round(Math.max(20_000, n * 250) * Math.max(0.1, settings.effort) * (mode === 'minDisruption' ? 0.5 : 1));
    let T = T0;
    const accept = (d: number) => d <= 0 || rand() < Math.exp(-d / T);
    for (let it = 0; it < iters; it++) {
      if ((it & 255) === 0) {
        if (Date.now() > deadline) {
          timedOut = true;
          break;
        }
        T = T0 * Math.pow(T1 / T0, it / iters);
      }
      iterations++;
      const r = rand();
      if (r < 0.45) {
        const i = Math.floor(rand() * n);
        const t = besideMate(i);
        if (t >= 0) swapInto(i, t, accept);
      } else if (r < 0.7) swapInto(Math.floor(rand() * n), Math.floor(rand() * m), accept);
      else {
        // exchange two runs of chairs, so whole families can trade places
        const len = 2 + Math.floor(rand() * 7);
        const p = Math.floor(rand() * m);
        const q = Math.floor(rand() * m);
        if (Math.abs(p - q) < len || chairs[p].col + len - 1 > chairs[p].secEnd || chairs[q].col + len - 1 > chairs[q].secEnd) continue;
        const who: number[] = [];
        const to: number[] = [];
        let ok = true;
        for (let k = 0; k < len && ok; k++)
          for (const [x, y] of [[p + k, q + k], [q + k, p + k]]) {
            const j = occ[x];
            if (j < 0) continue;
            if (span[j] > 1) ok = false;
            who.push(j);
            to.push(y);
          }
        if (ok && who.length) attempt(who, to, accept);
      }
      if (cost < bestCost - 1e-6) {
        bestCost = cost;
        bestA = Int32Array.from(a);
      }
    }
    restore(bestA);
    cost = bestCost;
  }

  // ---------- 3. polish ----------
  const better = (d: number) => d < -1e-6;
  const splitGroups = () => groups.map((_, g) => g).filter((g) => groupParts(g) > 1);
  for (let round = 0; round < 4 && Date.now() <= deadline + 1000; round++) {
    let improved = false;
    for (let i = 0; i < n; i++) if (a[i] < 0) for (let t = 0; t < m; t++) if (swapInto(i, t, better)) improved = true;
    for (const g of splitGroups())
      for (const i of groups[g].members)
        for (const j of groups[g].members) {
          if (i === j || a[j] < 0) continue;
          const c = chairs[a[j]];
          for (const t of [base[j] - 1, base[j] + span[j], a[j] - per, a[j] + per])
            if (t >= 0 && t < m && (Math.abs(t - a[j]) === per || chairs[t].section === c.section) && swapInto(i, t, better)) improved = true;
        }
    if (!improved) break;
  }

  // ---------- 4. validator-driven repair: the returned plan must be valid ----------
  const toAssignment = () => {
    const out: Record<string, string> = {};
    for (let i = 0; i < n; i++) if (a[i] >= 0) out[guests[i].id] = chairs[a[i]].id;
    return out;
  };
  let report = validateAssignment(input, toAssignment(), { diagnosis: dx });
  for (let round = 0; round <= n && !report.valid; round++) {
    const out = new Set<number>();
    for (const v of report.hard) {
      const gs = (v.guests ?? []).map((id) => gIx.get(id)).filter((x): x is number => x !== undefined && a[x] >= 0);
      gs.sort((x, y) => Number(wheel[x]) - Number(wheel[y]) || Number(pin.has(x)) - Number(pin.has(y)));
      // first try to keep all but one; later unseat everyone involved, so this always ends
      for (const x of round < 8 ? gs.slice(0, 1) : gs) out.add(x);
    }
    if (!out.size) break;
    for (const i of out) clear(i);
    cost = totalCost();
    if (round < 8) for (const i of out) for (let t = 0; t < m && a[i] < 0; t++) if (occ[t] < 0 && isFree(i, t)) attempt([i], [t], (d) => d < -UNSEATED / 2);
    report = validateAssignment(input, toAssignment(), { diagnosis: dx });
  }
  return { assignment: toAssignment(), report, iterations, timedOut, score: Math.round(totalCost()) };
}
