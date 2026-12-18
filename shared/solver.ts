/**
 * Shaadi Seating Solver — core optimisation engine.
 *
 * Model
 *  - Every attending guest is assigned to one table (or to a virtual "unseated" bucket
 *    if the hall simply does not have enough seats).
 *  - HARD rules (must never break): table capacity, wheelchair users only at accessible
 *    tables, "keep apart" pairs never at the same table.
 *  - SOFT rules (as good as possible): elders / "keep warm" guests away from draughty
 *    tables, VIPs and "near stage" requests near the stage, families and "together"
 *    pairs at the same table, and — when re-solving — don't move people who were
 *    already seated (so a last-minute RSVP does not reshuffle the whole hall).
 *
 * Algorithm
 *  1. Greedy start: hardest guests first (wheelchair, elders, big families), each placed
 *     at the table that adds the least cost.
 *  2. Simulated annealing with "move" and "swap" steps. Cost changes are computed
 *     incrementally (only the moved guest's neighbours are looked at), so 400+ guests
 *     solve in well under a second.
 *  3. Local-search polish, then a human-readable report of what could not be met.
 */
import type {
  Constraint,
  Guest,
  Issue,
  SolveInput,
  SolveResult,
  Table,
} from './types';

const HARD = 10_000;
const UNSEATED_COST = 5_000; // cheaper than breaking a hard rule, still very expensive

const W = {
  elderDraughty: 60,
  elderNormal: 15,
  warmDraughty: 400, // explicit wishes typed by the family weigh much more than defaults
  warmNormal: 120,
  nearStage: 400,
  vipNotNearStage: 10,
  together: 300,
  familyPerGuest: 60, // spread over the family's pairs
  moved: 12,
};

interface Pair {
  j: number;
  w: number;
  apart: boolean; // true: penalty if same table; false: penalty if different tables
}

/** Small, fast, seeded PRNG so results are reproducible. */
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

export function attendingGuests(guests: Guest[], includeMaybe: boolean): Guest[] {
  return guests.filter((g) => g.rsvp === 'yes' || (includeMaybe && g.rsvp === 'maybe'));
}

export function solve(input: SolveInput): SolveResult {
  const t0 = Date.now();
  const { tables, settings } = input;
  const guests = attendingGuests(input.guests, settings.includeMaybe);
  const n = guests.length;
  const m = tables.length;
  const U = m; // index of the virtual "unseated" bucket
  const rand = mulberry32(settings.seed || 1);

  const gIndex = new Map(guests.map((g, i) => [g.id, i]));
  const tIndex = new Map(tables.map((t, i) => [t.id, i]));

  const seats = guests.map((g) => (g.tags.includes('wheelchair') ? Math.max(1, settings.wheelchairSeats) : 1));
  const cap = tables.map((t) => Math.max(0, t.capacity));
  const maxTableCap = Math.max(1, ...cap);

  // ---------- per-guest extra wishes from constraints ----------
  const wantsWarm = new Array<boolean>(n).fill(false);
  const wantsStage = new Array<boolean>(n).fill(false);
  const pairs: Pair[][] = Array.from({ length: n }, () => []);
  const activeConstraints: Constraint[] = [];

  for (const c of input.constraints) {
    if (c.type === 'warm' || c.type === 'nearStage') {
      const i = gIndex.get(c.guest);
      if (i === undefined) continue;
      if (c.type === 'warm') wantsWarm[i] = true;
      else wantsStage[i] = true;
      activeConstraints.push(c);
    } else {
      const i = gIndex.get(c.a);
      const j = gIndex.get(c.b);
      if (i === undefined || j === undefined || i === j) continue;
      const apart = c.type === 'apart';
      const w = apart ? HARD : W.together;
      pairs[i].push({ j, w, apart });
      pairs[j].push({ j: i, w, apart });
      activeConstraints.push(c);
    }
  }

  // ---------- families ----------
  const families = new Map<string, number[]>();
  guests.forEach((g, i) => {
    const key = (g.family || `__solo_${g.id}`).trim().toLowerCase();
    if (!families.has(key)) families.set(key, []);
    families.get(key)!.push(i);
  });
  if (settings.keepFamiliesTogether) {
    for (const members of families.values()) {
      if (members.length < 2) continue;
      const w = W.familyPerGuest / Math.min(members.length - 1, Math.max(1, maxTableCap - 1));
      for (let x = 0; x < members.length; x++)
        for (let y = x + 1; y < members.length; y++) {
          pairs[members[x]].push({ j: members[y], w, apart: false });
          pairs[members[y]].push({ j: members[x], w, apart: false });
        }
    }
  }

  // ---------- unary cost matrix: guest i at table t ----------
  const prevIdx = new Int32Array(n).fill(-1);
  if (input.previous) {
    guests.forEach((g, i) => {
      const tid = input.previous![g.id];
      const ti = tid !== undefined ? tIndex.get(tid) : undefined;
      if (ti !== undefined) prevIdx[i] = ti;
    });
  }

  const unary = new Float64Array(n * (m + 1));
  for (let i = 0; i < n; i++) {
    const g = guests[i];
    const elder = g.tags.includes('elder');
    const wheel = g.tags.includes('wheelchair');
    const vip = g.tags.includes('vip');
    for (let t = 0; t < m; t++) {
      const tb = tables[t];
      let c = 0;
      if (wheel && !tb.accessible) c += HARD;
      if (elder) c += tb.zone === 'draughty' ? W.elderDraughty : tb.zone === 'normal' ? W.elderNormal : 0;
      if (wantsWarm[i]) c += tb.zone === 'draughty' ? W.warmDraughty : tb.zone === 'normal' ? W.warmNormal : 0;
      if (wantsStage[i] && !tb.nearStage) c += W.nearStage;
      if (vip && !tb.nearStage) c += W.vipNotNearStage;
      if (prevIdx[i] >= 0 && prevIdx[i] !== t) c += W.moved;
      unary[i * (m + 1) + t] = c;
    }
    unary[i * (m + 1) + U] = UNSEATED_COST + (prevIdx[i] >= 0 ? W.moved : 0);
  }

  // ---------- state ----------
  const a = new Int32Array(n).fill(U);
  const load = new Float64Array(m + 1);
  const overflow = (t: number, l: number) => (t === U ? 0 : Math.max(0, l - cap[t]) * HARD);

  function moveDelta(i: number, to: number): number {
    const from = a[i];
    if (from === to) return 0;
    const s = seats[i];
    let d = unary[i * (m + 1) + to] - unary[i * (m + 1) + from];
    if (from !== U) d += overflow(from, load[from] - s) - overflow(from, load[from]);
    if (to !== U) d += overflow(to, load[to] + s) - overflow(to, load[to]);
    const list = pairs[i];
    for (let k = 0; k < list.length; k++) {
      const p = list[k];
      const tj = a[p.j];
      const before = from !== U && tj === from ? 1 : 0;
      const after = to !== U && tj === to ? 1 : 0;
      d += p.apart ? p.w * (after - before) : p.w * (before - after);
    }
    return d;
  }

  function apply(i: number, to: number) {
    const from = a[i];
    load[from] -= seats[i];
    load[to] += seats[i];
    a[i] = to;
  }

  function totalCost(): number {
    let c = 0;
    for (let i = 0; i < n; i++) {
      c += unary[i * (m + 1) + a[i]];
      for (const p of pairs[i]) {
        if (p.j < i) continue;
        const same = a[i] !== U && a[i] === a[p.j];
        c += p.apart ? (same ? p.w : 0) : same ? 0 : p.w;
      }
    }
    for (let t = 0; t < m; t++) c += overflow(t, load[t]);
    return c;
  }

  // ---------- 1. initial placement ----------
  // keep previous seats (repair mode)
  for (let i = 0; i < n; i++) if (prevIdx[i] >= 0) apply(i, prevIdx[i]);

  const familySize = (i: number) =>
    families.get((guests[i].family || `__solo_${guests[i].id}`).trim().toLowerCase())!.length;
  const difficulty = (i: number) => {
    const g = guests[i];
    let d = 0;
    if (g.tags.includes('wheelchair')) d += 1000;
    if (pairs[i].some((p) => p.apart)) d += 500;
    if (g.tags.includes('elder') || wantsWarm[i]) d += 200;
    d += familySize(i);
    return d;
  };
  const order = Array.from({ length: n }, (_, i) => i)
    .filter((i) => a[i] === U)
    .sort((x, y) => difficulty(y) - difficulty(x) || guests[x].family.localeCompare(guests[y].family));

  for (const i of order) {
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
  }

  // ---------- 2. simulated annealing ----------
  let cost = totalCost();
  let bestCost = cost;
  let bestA = Int32Array.from(a);

  const maxCapacity = Math.max(0, ...cap);
  const blockFamilies = settings.keepFamiliesTogether
    ? [...families.values()].filter((f) => f.length >= 2 && maxCapacity > 1)
    : [];

  if (n > 1 && m > 0) {
    const iters = Math.round(Math.max(30_000, n * 700) * Math.max(0.1, settings.effort));
    const T0 = 60;
    const T1 = 0.3;
    for (let it = 0; it < iters; it++) {
      const T = T0 * Math.pow(T1 / T0, it / iters);
      const i = Math.floor(rand() * n);
      const r0 = rand();
      if (blockFamilies.length && r0 < 0.08) {
        // family block move: bring a whole family to one table, swapping out others
        const fam = blockFamilies[Math.floor(rand() * blockFamilies.length)];
        const target = rand() < 0.5 ? a[fam[Math.floor(rand() * fam.length)]] : Math.floor(rand() * m);
        if (target === U) continue;
        const famSet = new Set(fam);
        const atTarget = fam.filter((x) => a[x] === target).length;
        const movers = fam.filter((x) => a[x] !== target);
        // big families: only pull in as many as fit at the target table
        for (let k = movers.length - 1; k > 0; k--) {
          const r = Math.floor(rand() * (k + 1));
          [movers[k], movers[r]] = [movers[r], movers[k]];
        }
        movers.length = Math.min(movers.length, Math.max(0, cap[target] - atTarget));
        if (!movers.length) continue;
        const occupants: number[] = [];
        for (let x = 0; x < n; x++) if (a[x] === target && !famSet.has(x)) occupants.push(x);
        const log: Array<[number, number]> = []; // [guest, previousTable]
        let d = 0;
        for (const mv of movers) {
          const from = a[mv];
          d += moveDelta(mv, target);
          log.push([mv, from]);
          apply(mv, target);
          if (load[target] > cap[target] && occupants.length) {
            const k = Math.floor(rand() * occupants.length);
            const out = occupants.splice(k, 1)[0];
            d += moveDelta(out, from);
            log.push([out, target]);
            apply(out, from);
          }
        }
        if (d <= 0 || rand() < Math.exp(-d / T)) {
          cost += d;
        } else {
          for (let k = log.length - 1; k >= 0; k--) apply(log[k][0], log[k][1]);
        }
      } else if (r0 < 0.55) {
        // move
        const to = rand() < 0.01 ? U : Math.floor(rand() * m);
        const d = moveDelta(i, to);
        if (d <= 0 || rand() < Math.exp(-d / T)) {
          apply(i, to);
          cost += d;
        }
      } else {
        // swap with someone at a different table
        const j = Math.floor(rand() * n);
        const ti = a[i];
        const tj = a[j];
        if (ti === tj) continue;
        const d1 = moveDelta(i, tj);
        apply(i, tj);
        const d2 = moveDelta(j, ti);
        apply(j, ti);
        const d = d1 + d2;
        if (d <= 0 || rand() < Math.exp(-d / T)) {
          cost += d;
        } else {
          apply(j, tj);
          apply(i, ti);
        }
      }
      if (cost < bestCost - 1e-9) {
        bestCost = cost;
        bestA = Int32Array.from(a);
      }
    }
    // restore best
    load.fill(0);
    for (let i = 0; i < n; i++) {
      a[i] = bestA[i];
      load[a[i]] += seats[i];
    }
  }

  // ---------- 3. local-search polish ----------
  // "Move with eviction": put guest i at table t; if t overflows, send the
  // cheapest-to-move occupants back to i's old table. Handles wheelchair users
  // (2 seats) and full tables, which plain moves/swaps cannot.
  const occupantsOf = (t: number) => {
    const out: number[] = [];
    for (let x = 0; x < n; x++) if (a[x] === t) out.push(x);
    return out;
  };
  function tryEvictMove(i: number, t: number): boolean {
    const from = a[i];
    if (from === t || t === U) return false;
    const log: Array<[number, number]> = [];
    let d = moveDelta(i, t);
    log.push([i, from]);
    apply(i, t);
    let guard = 0;
    while (load[t] > cap[t] && guard++ < 4) {
      let bestJ = -1;
      let bestD = Infinity;
      for (const j of occupantsOf(t)) {
        if (j === i) continue;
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
    if (d < -1e-9) return true;
    for (let k = log.length - 1; k >= 0; k--) apply(log[k][0], log[k][1]);
    return false;
  }

  for (let round = 0; round < 4; round++) {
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
    // eviction moves for guests who are still unhappy where they sit
    for (let i = 0; i < n; i++) {
      const here = unary[i * (m + 1) + a[i]];
      const lonely = pairs[i].some((p) => !p.apart && a[p.j] !== a[i]);
      if (here <= 0 && !lonely) continue;
      for (let t = 0; t < m; t++) {
        if (unary[i * (m + 1) + t] >= HARD) continue;
        if (tryEvictMove(i, t)) {
          improved = true;
          break;
        }
      }
    }
    // regroup split families: try moving the whole family to each table (with evictions)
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
          while (load[t] > cap[t] && guard++ < 4) {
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
  cost = totalCost();

  // ---------- report ----------
  const assignment: Record<string, string> = {};
  const unseated: string[] = [];
  for (let i = 0; i < n; i++) {
    if (a[i] === U) unseated.push(guests[i].id);
    else assignment[guests[i].id] = tables[a[i]].id;
  }

  const issues: Issue[] = [];
  let hardViolations = 0;
  const tName = (t: number) => tables[t].name;

  if (unseated.length) {
    hardViolations += unseated.length;
    issues.push({
      severity: 'hard',
      message: `${unseated.length} guest(s) could not be seated — the hall is short on seats. Add tables or raise capacity.`,
    });
  }
  for (let t = 0; t < m; t++) {
    if (load[t] > cap[t]) {
      hardViolations++;
      issues.push({ severity: 'hard', message: `${tName(t)} is over capacity (${load[t]}/${cap[t]} seats).` });
    }
  }
  for (let i = 0; i < n; i++) {
    if (a[i] !== U && guests[i].tags.includes('wheelchair') && !tables[a[i]].accessible) {
      hardViolations++;
      issues.push({ severity: 'hard', message: `${guests[i].name} (wheelchair) is at ${tName(a[i])}, which is not accessible.` });
    }
  }
  for (const c of activeConstraints) {
    if (c.type === 'apart' || c.type === 'together') {
      const i = gIndex.get(c.a)!;
      const j = gIndex.get(c.b)!;
      const same = a[i] !== U && a[i] === a[j];
      if (c.type === 'apart' && same) {
        hardViolations++;
        issues.push({ severity: 'hard', message: `${guests[i].name} and ${guests[j].name} must be apart but share ${tName(a[i])}.` });
      }
      if (c.type === 'together' && !same) {
        issues.push({ severity: 'soft', message: `${guests[i].name} and ${guests[j].name} wanted to sit together but could not.` });
      }
    } else {
      const i = gIndex.get(c.guest)!;
      if (a[i] === U) continue;
      const tb = tables[a[i]];
      if (c.type === 'warm' && tb.zone === 'draughty')
        issues.push({ severity: 'soft', message: `${guests[i].name} asked for a warm spot but is at draughty ${tb.name}.` });
      if (c.type === 'nearStage' && !tb.nearStage)
        issues.push({ severity: 'soft', message: `${guests[i].name} asked to be near the stage but is at ${tb.name}.` });
    }
  }

  let familiesTogether = 0;
  let familiesTotal = 0;
  const maxCap = Math.max(0, ...cap);
  for (const members of families.values()) {
    if (members.length < 2) continue;
    familiesTotal++;
    const used = [...new Set(members.map((i) => a[i]).filter((t) => t !== U))];
    if (used.length <= 1) {
      familiesTogether++;
      continue;
    }
    const label = guests[members[0]].family;
    const where = used.map(tName).join(', ');
    const memberSet = new Set(members);
    const blockedByRule = members.some((i) => pairs[i].some((p) => p.apart && memberSet.has(p.j)));
    if (blockedByRule) {
      issues.push({ severity: 'soft', message: `${label} family is split across ${where} because of a keep-apart rule.` });
      continue;
    }
    if (members.length > maxCap) {
      issues.push({
        severity: 'soft',
        message: `${label} family (${members.length}) is bigger than one table — seated across ${where}.`,
      });
    } else {
      issues.push({ severity: 'soft', message: `${label} family (${members.length}) is split across ${where}.` });
    }
  }

  let eldersTotal = 0;
  let eldersWarm = 0;
  const coldElders: string[] = [];
  for (let i = 0; i < n; i++) {
    if (!guests[i].tags.includes('elder') || a[i] === U) continue;
    eldersTotal++;
    const z = tables[a[i]].zone;
    if (z === 'warm') eldersWarm++;
    if (z === 'draughty') coldElders.push(guests[i].name);
  }
  if (coldElders.length) {
    issues.push({
      severity: 'soft',
      message: `${coldElders.length} elder(s) ended up at draughty tables: ${coldElders.slice(0, 6).join(', ')}${coldElders.length > 6 ? '…' : ''}`,
    });
  }

  const moved: string[] = [];
  if (input.previous) {
    for (let i = 0; i < n; i++) {
      if (prevIdx[i] >= 0 && a[i] !== prevIdx[i]) moved.push(guests[i].id);
    }
  }

  let seatsUsed = 0;
  for (let t = 0; t < m; t++) seatsUsed += load[t];

  issues.sort((x, y) => (x.severity === y.severity ? 0 : x.severity === 'hard' ? -1 : 1));

  return {
    assignment,
    unseated,
    issues,
    score: Math.round(cost),
    hardViolations,
    moved,
    stats: {
      seatedGuests: n - unseated.length,
      seatsUsed,
      seatsAvailable: cap.reduce((s, c) => s + c, 0),
      familiesTogether,
      familiesTotal,
      eldersWarm,
      eldersTotal,
      ms: Date.now() - t0,
    },
  };
}

/** Build a simple hall: rows of round tables. Row 0 is nearest the stage; the back row is by the entrance. */
export function generateHall(count: number, capacity: number, perRow = 6): Table[] {
  const rows = Math.max(1, Math.ceil(count / perRow));
  const tables: Table[] = [];
  for (let k = 0; k < count; k++) {
    const row = Math.floor(k / perRow);
    const col = k % perRow;
    const lastRow = row === rows - 1 && rows > 2;
    const zone: Table['zone'] = lastRow ? 'draughty' : row <= 1 || (col > 0 && col < perRow - 1) ? 'warm' : 'normal';
    tables.push({
      id: `T${k + 1}`,
      name: `Table ${k + 1}`,
      capacity,
      zone,
      nearStage: row === 0,
      accessible: col === 0 || col === perRow - 1, // aisle ends
      row,
      col,
    });
  }
  return tables;
}
