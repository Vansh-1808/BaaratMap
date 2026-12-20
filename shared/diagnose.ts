/**
 * Deterministic prechecks. Everything reported as "proven" here is a counting or logic argument
 * that holds for EVERY possible assignment — unlike a heuristic that merely failed to find a seat.
 */
import type { Constraint, SolveInput, Table, Violation } from './types';
import { priorityOf } from './types';
import { effectiveTables, isVerifiedAccessible, wheelchairSpacesOf } from './venue';
import { isChairId, isChairMode } from './chairs';
import { diagnoseChairs } from './chair-validate';
import { attendingGuests, isWheelchair, pairKey, seatUnitsOf } from './units';

export interface Diagnosis {
  /** Proven shortages: some guests cannot be seated in any valid plan. */
  proven: Violation[];
  /** Rules that cannot all hold at once. */
  contradictions: Violation[];
  warnings: Violation[];
  /** Venue facts the software cannot verify. */
  venue: Violation[];
  /** Guest-specific proven reasons (e.g. pinned to a closed table). */
  guestReasons: Map<string, string>;
  numbers: {
    unitsNeeded: number;
    unitsAvailable: number;
    wheelchairUsers: number;
    verifiedWheelchairSpaces: number;
    unverifiedAccessibleTables: string[];
    warmRequiredUnits: number;
    warmUnitsAvailable: number;
  };
}

export class UnionFind {
  p = new Map<string, string>();
  find(x: string): string {
    if (!this.p.has(x)) this.p.set(x, x);
    const r = this.p.get(x)!;
    if (r === x) return x;
    const root = this.find(r);
    this.p.set(x, root);
    return root;
  }
  union(a: string, b: string) {
    this.p.set(this.find(a), this.find(b));
  }
}

/** A lock made in the other mode. It is kept for when the planner switches back, but it cannot apply now. */
export const lockForOtherMode = (c: Constraint, input: SolveInput) => c.type === 'pin' && isChairId(c.table) !== isChairMode(input);

export function diagnose(input: SolveInput): Diagnosis {
  if (isChairMode(input)) return diagnoseChairs(input);
  const { settings } = input;
  const attending = attendingGuests(input.guests, settings.includeMaybe);
  const byId = new Map(attending.map((g) => [g.id, g]));
  const allTables = new Map(input.tables.map((t) => [t.id, t]));
  const tables: Table[] = effectiveTables(input.tables, input.venue);
  const activeById = new Map(tables.map((t) => [t.id, t]));
  const units = (id: string) => seatUnitsOf(byId.get(id)!, settings);

  const proven: Violation[] = [];
  const contradictions: Violation[] = [];
  const warnings: Violation[] = [];
  const venue: Violation[] = [];
  const guestReasons = new Map<string, string>();
  const tableLabel = (id: string) => allTables.get(id)?.name ?? id;

  // ---------- rules that only mention attending guests ----------
  const rules: Constraint[] = [];
  const seen = new Map<string, Constraint>();
  for (const c of input.constraints) {
    if (lockForOtherMode(c, input)) continue;
    const ids = c.type === 'apart' || c.type === 'together' ? [c.a, c.b] : [c.guest];
    if (!ids.every((x) => byId.has(x))) {
      warnings.push({ code: 'RULE_NOT_ATTENDING', message: `Rule "${c.note ?? c.type}" ignored: a guest in it is not attending.`, constraintId: c.id, guests: ids });
      continue;
    }
    const k = pairKey(c);
    const prev = seen.get(k);
    if (prev && !(c.type === 'pin' && prev.type === 'pin' && prev.table !== c.table)) {
      warnings.push({ code: 'DUPLICATE_RULE', message: `Duplicate rule ignored: ${c.note ?? c.type}.`, constraintId: c.id, guests: ids });
      continue;
    }
    seen.set(k, c);
    rules.push(c);
  }

  // ---------- capacity ----------
  const unitsNeeded = attending.reduce((s, g) => s + seatUnitsOf(g, settings), 0);
  const unitsAvailable = tables.reduce((s, t) => s + t.capacity, 0);
  if (!tables.length) {
    proven.push({ code: 'NO_TABLES', message: 'There are no active tables in the venue.' });
  } else if (unitsNeeded > unitsAvailable) {
    proven.push({
      code: 'CAPACITY_SHORTFALL',
      message: `Total capacity is short: ${attending.length} guests need ${unitsNeeded} seat units but active tables offer ${unitsAvailable} (${unitsNeeded - unitsAvailable} short).`,
    });
  }

  // ---------- accessibility ----------
  const wheel = attending.filter(isWheelchair);
  const verified = tables.filter(isVerifiedAccessible);
  const verifiedSpaces = verified.reduce((s, t) => s + wheelchairSpacesOf(t), 0);
  const unverified = tables.filter((t) => t.accessible && !isVerifiedAccessible(t)).map((t) => t.id);
  if (unverified.length) {
    venue.push({
      code: 'ACCESS_UNVERIFIED',
      message: `${unverified.length} table(s) are marked accessible but nobody has verified the route and space yet: ${unverified.map(tableLabel).join(', ')}. They are not used for wheelchair users until verified.`,
      tables: unverified,
    });
  }
  if (wheel.length > verifiedSpaces) {
    proven.push({
      code: 'ACCESS_SHORTFALL',
      message: `Accessible seating is short: ${wheel.length} wheelchair user(s) but only ${verifiedSpaces} verified wheelchair space(s)${verified.length ? ` at ${verified.map((t) => t.name).join(', ')}` : ''}.${unverified.length ? ' Verifying the unverified accessible tables may fix this.' : ''}`,
      guests: wheel.map((g) => g.id),
    });
  }
  const wheelUnits = wheel.reduce((s, g) => s + seatUnitsOf(g, settings), 0);
  const verifiedUnits = verified.reduce((s, t) => s + t.capacity, 0);
  if (wheel.length && wheelUnits > verifiedUnits) {
    proven.push({ code: 'ACCESS_CAPACITY', message: `Wheelchair users need ${wheelUnits} seat units at verified accessible tables, which only have ${verifiedUnits}.`, guests: wheel.map((g) => g.id) });
  }

  // ---------- mandatory comfort ----------
  const warmHard = rules.filter((c) => c.type === 'warm' && priorityOf(c) === 'hard') as Extract<Constraint, { type: 'warm' }>[];
  const warmTables = tables.filter((t) => t.zone === 'warm');
  const warmRequiredUnits = warmHard.reduce((s, c) => s + units(c.guest), 0);
  const warmUnitsAvailable = warmTables.reduce((s, t) => s + t.capacity, 0);
  if (warmHard.length && warmRequiredUnits > warmUnitsAvailable) {
    proven.push({
      code: 'WARM_SHORTFALL',
      message: `Mandatory warm seating is short: ${warmHard.length} guest(s) must be warm (${warmRequiredUnits} seat units) but warm tables offer ${warmUnitsAvailable}. Comfort zones are estimates — check heaters on site.`,
      guests: warmHard.map((c) => c.guest),
    });
  }
  for (const c of warmHard) {
    const g = byId.get(c.guest)!;
    if (isWheelchair(g) && !warmTables.some(isVerifiedAccessible)) {
      guestReasons.set(g.id, `${g.name} needs a warm AND verified accessible table; none exists.`);
      proven.push({ code: 'WARM_ACCESS', message: `${g.name} must be warm and needs wheelchair access, but no warm table has verified access.`, guests: [g.id] });
    }
  }
  const stageHard = rules.filter((c) => c.type === 'nearStage' && priorityOf(c) === 'hard') as Extract<Constraint, { type: 'nearStage' }>[];
  const stageUnits = tables.filter((t) => t.nearStage).reduce((s, t) => s + t.capacity, 0);
  const stageNeed = stageHard.reduce((s, c) => s + units(c.guest), 0);
  if (stageHard.length && stageNeed > stageUnits) {
    proven.push({ code: 'STAGE_SHORTFALL', message: `${stageHard.length} guest(s) must be near the stage (${stageNeed} units) but near-stage tables offer ${stageUnits}.`, guests: stageHard.map((c) => c.guest) });
  }

  // ---------- pins ----------
  const pins = rules.filter((c) => c.type === 'pin') as Extract<Constraint, { type: 'pin' }>[];
  const pinsByGuest = new Map<string, Set<string>>();
  const pinnedUnits = new Map<string, number>();
  for (const p of pins) {
    const g = byId.get(p.guest)!;
    if (!pinsByGuest.has(g.id)) pinsByGuest.set(g.id, new Set());
    pinsByGuest.get(g.id)!.add(p.table);
    const t = activeById.get(p.table);
    if (!t) {
      guestReasons.set(g.id, `${g.name} is locked to ${tableLabel(p.table)}, which is closed or removed.`);
      contradictions.push({ code: 'PIN_INACTIVE', message: `${g.name} is locked to ${tableLabel(p.table)}, which is closed or removed. Unlock or reopen the table.`, guests: [g.id], tables: [p.table], constraintId: p.id });
      continue;
    }
    if (isWheelchair(g) && !isVerifiedAccessible(t)) {
      guestReasons.set(g.id, `${g.name} is locked to ${t.name}, which has no verified wheelchair access.`);
      contradictions.push({ code: 'PIN_ACCESS', message: `${g.name} uses a wheelchair but is locked to ${t.name}, which has no verified access.`, guests: [g.id], tables: [t.id], constraintId: p.id });
    }
    if (warmHard.some((w) => w.guest === g.id) && t.zone !== 'warm') {
      guestReasons.set(g.id, `${g.name} must be warm but is locked to ${t.name} (${t.zone}).`);
      contradictions.push({ code: 'PIN_WARM', message: `${g.name} must be warm but is locked to ${t.name}, which is ${t.zone}.`, guests: [g.id], tables: [t.id], constraintId: p.id });
    }
    pinnedUnits.set(t.id, (pinnedUnits.get(t.id) ?? 0) + units(g.id));
  }
  for (const [gid, ts] of pinsByGuest) {
    if (ts.size > 1) {
      guestReasons.set(gid, `${byId.get(gid)!.name} is locked to more than one table.`);
      contradictions.push({ code: 'PIN_MULTIPLE', message: `${byId.get(gid)!.name} is locked to ${[...ts].map(tableLabel).join(' and ')}.`, guests: [gid], tables: [...ts] });
    }
  }
  for (const [tid, u] of pinnedUnits) {
    const t = activeById.get(tid)!;
    if (u > t.capacity) contradictions.push({ code: 'PIN_OVERFLOW', message: `Locked guests at ${t.name} need ${u} seat units but it has ${t.capacity}.`, tables: [tid] });
  }

  // ---------- hard together groups ----------
  const uf = new UnionFind();
  const hardTogether = rules.filter((c) => c.type === 'together' && priorityOf(c) === 'hard') as Extract<Constraint, { type: 'together' }>[];
  for (const c of hardTogether) uf.union(c.a, c.b);
  const groups = new Map<string, string[]>();
  for (const c of hardTogether)
    for (const x of [c.a, c.b]) {
      const r = uf.find(x);
      if (!groups.has(r)) groups.set(r, []);
      if (!groups.get(r)!.includes(x)) groups.get(r)!.push(x);
    }
  const maxCap = Math.max(0, ...tables.map((t) => t.capacity));
  const hardApart = rules.filter((c) => c.type === 'apart' && priorityOf(c) === 'hard') as Extract<Constraint, { type: 'apart' }>[];
  for (const members of groups.values()) {
    const names = members.map((m) => byId.get(m)!.name).join(', ');
    const u = members.reduce((s, m) => s + units(m), 0);
    if (u > maxCap) {
      contradictions.push({ code: 'GROUP_TOO_BIG', message: `Must-sit-together group (${names}) needs ${u} seat units; the largest table has ${maxCap}.`, guests: members });
      for (const m of members) guestReasons.set(m, `Must sit with a group larger than any table.`);
    }
    if (members.some(isWheelchairId) && u > Math.max(0, ...tables.filter(isVerifiedAccessible).map((t) => t.capacity))) {
      contradictions.push({ code: 'GROUP_ACCESS', message: `Group (${names}) includes a wheelchair user and needs ${u} units, more than any verified accessible table holds.`, guests: members });
    }
    const set = new Set(members);
    for (const a of hardApart) {
      if (set.has(a.a) && set.has(a.b)) {
        contradictions.push({
          code: 'TOGETHER_APART',
          message: `${byId.get(a.a)!.name} and ${byId.get(a.b)!.name} must be kept apart, but must-sit-together rules link them (${names}).`,
          guests: [a.a, a.b],
          constraintId: a.id,
        });
      }
    }
    const pinned = new Set(members.flatMap((m) => [...(pinsByGuest.get(m) ?? [])]));
    if (pinned.size > 1) contradictions.push({ code: 'GROUP_PINS', message: `Group (${names}) must sit together but members are locked to different tables.`, guests: members, tables: [...pinned] });
  }
  function isWheelchairId(id: string) {
    return isWheelchair(byId.get(id)!);
  }
  for (const a of hardApart) {
    const pa = pinsByGuest.get(a.a);
    const pb = pinsByGuest.get(a.b);
    if (pa && pb && [...pa].some((t) => pb.has(t)))
      contradictions.push({ code: 'APART_PINNED', message: `${byId.get(a.a)!.name} and ${byId.get(a.b)!.name} must be apart but are locked to the same table.`, guests: [a.a, a.b], constraintId: a.id });
  }

  return {
    proven,
    contradictions,
    warnings,
    venue,
    guestReasons,
    numbers: {
      unitsNeeded,
      unitsAvailable,
      wheelchairUsers: wheel.length,
      verifiedWheelchairSpaces: verifiedSpaces,
      unverifiedAccessibleTables: unverified,
      warmRequiredUnits,
      warmUnitsAvailable,
    },
  };
}

/** Rules the solver should actually use (attending guests only, duplicates removed). */
export function activeRules(input: SolveInput): Constraint[] {
  const attending = new Set(attendingGuests(input.guests, input.settings.includeMaybe).map((g) => g.id));
  const seen = new Set<string>();
  const out: Constraint[] = [];
  for (const c of input.constraints) {
    if (lockForOtherMode(c, input)) continue;
    const ids = c.type === 'apart' || c.type === 'together' ? [c.a, c.b] : [c.guest];
    if (!ids.every((x) => attending.has(x))) continue;
    const k = c.type === 'pin' ? `pin:${c.guest}:${c.table}` : pairKey(c);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(c);
  }
  return out;
}
