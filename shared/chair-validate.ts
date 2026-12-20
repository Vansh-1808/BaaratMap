/**
 * Chair Mode prechecks and independent validator.
 *
 * Like validate.ts it does NOT import the optimizer. It rebuilds who sits where from the plan alone
 * and checks every chair, clearance, lock and rule against the layout. Publication uses this check.
 */
import type { Constraint, Guest, Metrics, PlanStatus, SolveInput, UnseatedGuest, ValidationReport, Violation, Zone } from './types';
import { priorityOf } from './types';
import { activeRules, lockForOtherMode, UnionFind, type Diagnosis } from './diagnose';
import { chairGrid, farEnough, footprint, rowLabel, touching, type Chair } from './chairs';
import { comfortOf, isVerifiedAccessible } from './venue';
import { attendingGuests, familyKey, isWheelchair, pairKey, seatUnitsOf } from './units';
import { stabilityOf } from './validate';

const label = (c: Pick<Chair, 'row' | 'col'>) => `Row ${rowLabel(c.row)}, Chair ${c.col + 1}`;

type Pin = Extract<Constraint, { type: 'pin' }>;
type Pairwise = Extract<Constraint, { type: 'apart' | 'together' }>;

export function chairZones(input: SolveInput): Zone[] {
  return chairGrid(input.seating!.chairs!).chairs.map((c) => (input.venue ? comfortOf(c, input.venue).zone : 'normal'));
}

/** Chairs this guest may occupy: open, and not held back unless the guest is locked to this spot. */
const usable = (c: Chair | undefined, pinned: boolean) => !!c && c.active !== false && (!c.reserved || pinned);

export function diagnoseChairs(input: SolveInput): Diagnosis {
  const { settings } = input;
  const layout = input.seating!.chairs!;
  const { chairs, byId: chairIx } = chairGrid(layout);
  const zones = chairZones(input);
  const attending = attendingGuests(input.guests, settings.includeMaybe);
  const byId = new Map(attending.map((g) => [g.id, g]));
  const units = (id: string) => seatUnitsOf(byId.get(id)!, settings);
  const name = (id: string) => byId.get(id)!.name;

  const proven: Violation[] = [];
  const contradictions: Violation[] = [];
  const warnings: Violation[] = [];
  const venue: Violation[] = [];
  const guestReasons = new Map<string, string>();

  const rules: Constraint[] = [];
  const seen = new Map<string, Constraint>();
  let otherMode = 0;
  for (const c of input.constraints) {
    if (lockForOtherMode(c, input)) {
      otherMode++;
      continue;
    }
    const ids = c.type === 'apart' || c.type === 'together' ? [c.a, c.b] : [c.guest];
    if (!ids.every((x) => byId.has(x))) {
      warnings.push({ code: 'RULE_NOT_ATTENDING', message: `Rule "${c.note ?? c.type}" ignored: a guest in it is not attending.`, constraintId: c.id, guests: ids });
      continue;
    }
    const prev = seen.get(pairKey(c));
    if (prev && !(c.type === 'pin' && prev.type === 'pin' && prev.table !== c.table)) {
      warnings.push({ code: 'DUPLICATE_RULE', message: `Duplicate rule ignored: ${c.note ?? c.type}.`, constraintId: c.id, guests: ids });
      continue;
    }
    seen.set(pairKey(c), c);
    rules.push(c);
  }
  if (otherMode) warnings.push({ code: 'LOCK_OTHER_MODE', message: `${otherMode} table lock(s) do not apply to chairs. They are kept and apply again in Table Mode.` });

  // ---------- capacity ----------
  const pins = rules.filter((c): c is Pin => c.type === 'pin');
  const pinnedUnits = new Map<string, number>(); // reserved chairs become usable for the guest locked there
  for (const p of pins) {
    const c = chairs[chairIx.get(p.table) ?? -1];
    const f = c && footprint(c, units(p.guest));
    if (f) for (let k = f.from; k <= f.to; k++) if (chairs[c.row * layout.perRow + k].reserved) pinnedUnits.set(chairs[c.row * layout.perRow + k].id, 1);
  }
  const open = chairs.filter((c) => c.active !== false);
  const held = open.filter((c) => c.reserved && !pinnedUnits.has(c.id)).length;
  const unitsAvailable = open.length - held;
  const unitsNeeded = attending.reduce((s, g) => s + seatUnitsOf(g, settings), 0);
  if (!unitsAvailable) proven.push({ code: 'NO_TABLES', message: 'There are no open chairs in the layout.' });
  else if (unitsNeeded > unitsAvailable)
    proven.push({ code: 'CAPACITY_SHORTFALL', message: `Not enough chairs: ${attending.length} guests need ${unitsNeeded} chairs (including wheelchair clearance) but ${unitsAvailable} are open (${unitsNeeded - unitsAvailable} short).` });
  if (held) venue.push({ code: 'CHAIRS_RESERVED', message: `${held} reserved chair(s) are kept empty. Lock a guest to a reserved chair to use it.` });

  // ---------- wheelchair spaces ----------
  const wheel = attending.filter(isWheelchair);
  const need = Math.min(...(wheel.length ? wheel.map((g) => seatUnitsOf(g, settings)) : [settings.wheelchairSeats]));
  const spaces = open.filter((c) => c.accessible);
  const fits = (c: Chair) => {
    const f = footprint(c, need);
    if (!f) return false;
    for (let k = f.from; k <= f.to; k++) {
      const x = chairs[c.row * layout.perRow + k];
      if (x.active === false || (x.reserved && !pinnedUnits.has(x.id))) return false;
    }
    return true;
  };
  const verified = spaces.filter((c) => isVerifiedAccessible(c) && fits(c));
  const unverified = spaces.filter((c) => !isVerifiedAccessible(c));
  const noRoom = spaces.filter((c) => !fits(c));
  if (unverified.length)
    venue.push({
      code: 'ACCESS_UNVERIFIED',
      message: `${unverified.length} wheelchair space(s) are planned but nobody has verified the route and space yet: ${unverified.slice(0, 12).map((c) => c.name).join(', ')}${unverified.length > 12 ? '…' : ''}. They are not used for wheelchair users until verified.`,
      tables: unverified.map((c) => c.id),
    });
  if (noRoom.length) venue.push({ code: 'ACCESS_NO_CLEARANCE', message: `${noRoom.length} wheelchair space(s) lack clear chairs beside them and are not used: ${noRoom.slice(0, 12).map((c) => c.name).join(', ')}.`, tables: noRoom.map((c) => c.id) });
  if (wheel.length > verified.length)
    proven.push({
      code: 'ACCESS_SHORTFALL',
      message: `Accessible seating is short: ${wheel.length} wheelchair user(s) but only ${verified.length} verified wheelchair space(s).${unverified.length ? ' Verifying the unverified spaces may fix this.' : ''}`,
      guests: wheel.map((g) => g.id),
    });

  // ---------- mandatory comfort ----------
  const canUse = (c: Chair) => c.active !== false && (!c.reserved || pinnedUnits.has(c.id));
  const warmHard = rules.filter((c) => c.type === 'warm' && priorityOf(c) === 'hard') as Extract<Constraint, { type: 'warm' }>[];
  const warmChairs = chairs.filter((c, i) => canUse(c) && zones[i] === 'warm');
  if (warmHard.length > warmChairs.length)
    proven.push({ code: 'WARM_SHORTFALL', message: `Mandatory warm seating is short: ${warmHard.length} guest(s) must be warm but only ${warmChairs.length} chairs are warm. Comfort zones are estimates — check heaters on site.`, guests: warmHard.map((c) => c.guest) });
  for (const c of warmHard) {
    const g = byId.get(c.guest)!;
    if (isWheelchair(g) && !warmChairs.some((x) => isVerifiedAccessible(x) && fits(x))) {
      guestReasons.set(g.id, `${g.name} needs a warm AND verified wheelchair space; none exists.`);
      proven.push({ code: 'WARM_ACCESS', message: `${g.name} must be warm and needs wheelchair access, but no warm wheelchair space is verified.`, guests: [g.id] });
    }
  }
  const stageHard = rules.filter((c) => c.type === 'nearStage' && priorityOf(c) === 'hard') as Extract<Constraint, { type: 'nearStage' }>[];
  const stageChairs = chairs.filter((c) => canUse(c) && c.nearStage).length;
  if (stageHard.length > stageChairs)
    proven.push({ code: 'STAGE_SHORTFALL', message: `${stageHard.length} guest(s) must be near the stage but the front rows have ${stageChairs} open chairs.`, guests: stageHard.map((c) => c.guest) });

  // ---------- locks ----------
  const pinOf = new Map<string, Chair>();
  const takenBy = new Map<string, string>();
  const add = (code: string, message: string, guests: string[], tables: string[], constraintId?: string) => contradictions.push({ code, message, guests, tables, constraintId });
  for (const p of pins) {
    const g = byId.get(p.guest)!;
    const c = chairs[chairIx.get(p.table) ?? -1];
    if (pinOf.has(g.id)) {
      guestReasons.set(g.id, `${g.name} is locked to more than one chair.`);
      add('PIN_MULTIPLE', `${g.name} is locked to ${label(pinOf.get(g.id)!)} and ${c ? label(c) : p.table}.`, [g.id], [p.table], p.id);
      continue;
    }
    const f = c && footprint(c, units(g.id));
    const cells = f ? Array.from({ length: f.to - f.from + 1 }, (_, k) => chairs[c.row * layout.perRow + f.from + k]) : [];
    if (!c || !f || cells.some((x) => x.active === false)) {
      const where = c ? label(c) : p.table.replace(/^c:/, '');
      guestReasons.set(g.id, `${g.name} is locked to ${where}, which is unavailable or has no clear space beside it.`);
      add('PIN_INACTIVE', `${g.name} is locked to ${where}, which is unavailable or has no clear space beside it. Unlock the guest or reopen the chair.`, [g.id], [p.table], p.id);
      continue;
    }
    pinOf.set(g.id, c);
    if (isWheelchair(g) && !isVerifiedAccessible(c)) {
      guestReasons.set(g.id, `${g.name} is locked to ${label(c)}, which has no verified wheelchair access.`);
      add('PIN_ACCESS', `${g.name} uses a wheelchair but is locked to ${label(c)}, which is not a verified wheelchair space.`, [g.id], [c.id], p.id);
    }
    if (warmHard.some((w) => w.guest === g.id) && zones[chairIx.get(c.id)!] !== 'warm') {
      guestReasons.set(g.id, `${g.name} must be warm but is locked to ${label(c)} (${zones[chairIx.get(c.id)!]}).`);
      add('PIN_WARM', `${g.name} must be warm but is locked to ${label(c)}, which is ${zones[chairIx.get(c.id)!]}.`, [g.id], [c.id], p.id);
    }
    for (const x of cells) {
      const other = takenBy.get(x.id);
      if (other) {
        guestReasons.set(g.id, `${g.name} and ${name(other)} are locked to the same chair.`);
        add('PIN_OVERFLOW', `${g.name} and ${name(other)} are locked to the same space at ${label(x)}.`, [other, g.id], [x.id], p.id);
        break;
      }
      takenBy.set(x.id, g.id);
    }
  }

  // ---------- rules against rules ----------
  const uf = new UnionFind();
  const hardTogether = rules.filter((c): c is Pairwise => c.type === 'together' && priorityOf(c) === 'hard');
  for (const c of hardTogether) uf.union(c.a, c.b);
  for (const a of rules.filter((c): c is Pairwise => c.type === 'apart' && priorityOf(c) === 'hard')) {
    const pa = pinOf.get(a.a);
    const pb = pinOf.get(a.b);
    if (pa && pb && !farEnough(pa, pb, layout)) add('APART_PINNED', `${name(a.a)} and ${name(a.b)} must be apart but are locked to chairs that are too close.`, [a.a, a.b], [pa.id, pb.id], a.id);
    // a direct pair sits in touching chairs, so it can never also be far apart
    if (hardTogether.some((t) => pairKey({ ...t, type: 'apart' }) === pairKey(a))) add('TOGETHER_APART', `${name(a.a)} and ${name(a.b)} must be kept apart and must sit together.`, [a.a, a.b], [], a.id);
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
      verifiedWheelchairSpaces: verified.length,
      unverifiedAccessibleTables: unverified.map((c) => c.id),
      warmRequiredUnits: warmHard.length,
      warmUnitsAvailable: warmChairs.length,
    },
  };
}

export function validateChairs(
  input: SolveInput,
  assignment: Record<string, string>,
  opts: { diagnosis?: Diagnosis; previous?: Record<string, string> } = {},
): ValidationReport {
  const { settings } = input;
  const layout = input.seating!.chairs!;
  const { chairs, byId: chairIx } = chairGrid(layout);
  const zones = chairZones(input);
  const dx = opts.diagnosis ?? diagnoseChairs(input);
  const all = new Map(input.guests.map((g) => [g.id, g]));
  const attending = attendingGuests(input.guests, settings.includeMaybe);
  const attendingIds = new Set(attending.map((g) => g.id));
  const rules = activeRules(input);
  const name = (id: string) => all.get(id)?.name ?? id;
  const unitsOf = (id: string) => seatUnitsOf(all.get(id)!, settings);
  const hard: Violation[] = [];
  const soft: Violation[] = [];

  const locked = new Map<string, string>();
  for (const c of rules) if (c.type === 'pin') locked.set(c.guest, c.table);

  // ---------- 1. one known, attending guest per open chair, with clearance ----------
  const seated = new Map<string, Chair>();
  const taken = new Map<number, string>(); // chair index -> guest, including clearance chairs
  for (const [gid, sid] of Object.entries(assignment ?? {})) {
    const g = all.get(gid);
    if (!g) {
      hard.push({ code: 'UNKNOWN_GUEST', message: `Plan seats an unknown guest id "${gid}".`, guests: [gid] });
      continue;
    }
    if (!attendingIds.has(gid)) {
      hard.push({ code: 'NOT_ATTENDING', message: `${g.name} is not attending (RSVP ${g.rsvp}) but has a seat.`, guests: [gid], tables: [sid] });
      continue;
    }
    const c = chairs[chairIx.get(sid) ?? -1];
    if (!c) {
      hard.push({ code: 'UNKNOWN_TABLE', message: `${g.name} is seated at unknown chair "${sid}".`, guests: [gid], tables: [sid] });
      continue;
    }
    seated.set(gid, c);
    const f = footprint(c, unitsOf(gid));
    if (!f) {
      hard.push({ code: 'NO_CLEARANCE', message: `${g.name} needs ${unitsOf(gid)} chair widths, which do not fit at ${label(c)}.`, guests: [gid], tables: [sid] });
      continue;
    }
    for (let k = f.from; k <= f.to; k++) {
      const i = c.row * layout.perRow + k;
      const x = chairs[i];
      const part = k === c.col ? '' : ` (the clear space beside ${c.name})`;
      if (x.active === false) hard.push({ code: 'TABLE_INACTIVE', message: `${g.name} is using ${label(x)}${part}, which is unavailable.`, guests: [gid], tables: [x.id] });
      else if (!usable(x, locked.get(gid) === sid)) hard.push({ code: 'CHAIR_RESERVED', message: `${g.name} is using ${label(x)}${part}, which is reserved.`, guests: [gid], tables: [x.id] });
      const other = taken.get(i);
      if (other) hard.push({ code: 'CHAIR_TAKEN', message: `${label(x)} is given to both ${name(other)} and ${g.name}${part}.`, guests: [other, gid], tables: [x.id] });
      else taken.set(i, gid);
    }
    if (isWheelchair(g) && !isVerifiedAccessible(c))
      hard.push({ code: 'ACCESS', message: `${g.name} uses a wheelchair but ${label(c)} is not a ${c.accessible ? 'verified ' : ''}wheelchair space.`, guests: [gid], tables: [sid] });
  }
  const zoneOf = (gid: string) => zones[chairIx.get(seated.get(gid)!.id)!];
  const at = (gid: string) => label(seated.get(gid)!);

  /** Splits people into groups of touching chairs. Looks only at neighbouring chairs, so it stays linear. */
  const clusters = (ids: string[]): Map<string, string> => {
    const uf = new UnionFind();
    const set = new Set(ids);
    for (const id of ids) {
      const c = seated.get(id);
      const f = c && footprint(c, unitsOf(id));
      if (!c || !f) continue;
      const near = [f.from - 1, f.to + 1].filter((k) => k >= c.secStart && k <= c.secEnd).map((k) => c.row * layout.perRow + k);
      for (let k = f.from; k <= f.to; k++) near.push((c.row + 1) * layout.perRow + k);
      for (const i of near) {
        const other = taken.get(i);
        if (other && other !== id && set.has(other)) uf.union(id, other);
      }
    }
    return new Map(ids.filter((x) => seated.has(x)).map((x) => [x, uf.find(x)]));
  };

  // ---------- 2. rules ----------
  const together = (ps: Array<'hard' | 'soft'>) => {
    const uf = new UnionFind();
    const rs = rules.filter((c): c is Pairwise => c.type === 'together' && ps.includes(priorityOf(c)));
    for (const c of rs) uf.union(c.a, c.b);
    const groups = new Map<string, Set<string>>();
    for (const c of rs) {
      const r = uf.find(c.a);
      if (!groups.has(r)) groups.set(r, new Set());
      groups.get(r)!.add(c.a).add(c.b);
    }
    const cluster = new Map<string, string>();
    for (const g of groups.values()) for (const [k, v] of clusters([...g])) cluster.set(k, v);
    return cluster;
  };
  const hardCluster = together(['hard']);
  const anyCluster = together(['hard', 'soft']);

  const counts = { hardTotal: 0, hardMet: 0, softTotal: 0, softMet: 0 };
  for (const c of rules) {
    const isHard = priorityOf(c) === 'hard';
    let met = true;
    let msg = '';
    const ids = c.type === 'apart' || c.type === 'together' ? [c.a, c.b] : [c.guest];
    const tables = ids.filter((x) => seated.has(x)).map((x) => seated.get(x)!.id);
    if (c.type === 'apart') {
      const a = seated.get(c.a);
      const b = seated.get(c.b);
      met = !a || !b || farEnough(a, b, layout);
      if (!met) msg = `${name(c.a)} (${at(c.a)}) and ${name(c.b)} (${at(c.b)}) must be at least ${layout.apartRows} rows or ${layout.apartChairs} chairs apart.`;
    } else if (c.type === 'together') {
      const a = seated.get(c.a);
      const b = seated.get(c.b);
      const cl = isHard ? hardCluster : anyCluster;
      met = !!a && !!b && (touching(a, unitsOf(c.a), b, unitsOf(c.b)) || cl.get(c.a) === cl.get(c.b));
      if (!met && isHard && !a && !b) met = true; // both unseated: reported as unseated
      msg = `${name(c.a)} and ${name(c.b)} ${isHard ? 'must' : 'wanted to'} sit together but ${a && b ? `are at ${label(a)} and ${label(b)}` : 'one of them has no seat'}.`;
    } else if (!seated.has(c.guest)) {
      met = isHard;
      msg = `${name(c.guest)} has no seat, so their ${c.type === 'warm' ? 'warm seat' : c.type === 'pin' ? 'locked chair' : 'near-stage'} wish is unmet.`;
    } else if (c.type === 'warm') {
      met = zoneOf(c.guest) === 'warm';
      msg = `${name(c.guest)} ${isHard ? 'must' : 'asked to'} sit warm but ${at(c.guest)} is ${zoneOf(c.guest)} (estimated).`;
    } else if (c.type === 'nearStage') {
      met = seated.get(c.guest)!.nearStage;
      msg = `${name(c.guest)} ${isHard ? 'must' : 'asked to'} be near the stage but is at ${at(c.guest)}.`;
    } else {
      met = seated.get(c.guest)!.id === c.table;
      msg = `${name(c.guest)} is locked to ${label(chairs[chairIx.get(c.table)!] ?? { row: 0, col: 0 })} but is at ${at(c.guest)}.`;
    }
    counts[isHard ? 'hardTotal' : 'softTotal']++;
    if (met) counts[isHard ? 'hardMet' : 'softMet']++;
    else (isHard ? hard : soft).push({ code: `${isHard ? 'RULE' : 'PREF'}_${c.type.toUpperCase()}`, message: msg, guests: ids, tables, constraintId: c.id });
  }

  // ---------- 3. unseated guests and their reasons ----------
  const proven = new Set(dx.proven.map((p) => p.code));
  const mustWarm = new Set(rules.filter((c) => c.type === 'warm' && priorityOf(c) === 'hard').map((c) => (c as { guest: string }).guest));
  const unseated: UnseatedGuest[] = attending
    .filter((g) => !seated.has(g.id))
    .map((g) => {
      const own = dx.guestReasons.get(g.id);
      if (own) return { guestId: g.id, reason: own, proven: true };
      if (isWheelchair(g) && proven.has('ACCESS_SHORTFALL'))
        return { guestId: g.id, reason: `Not enough verified wheelchair spaces (${dx.numbers.wheelchairUsers} users, ${dx.numbers.verifiedWheelchairSpaces} verified).`, proven: true };
      if (mustWarm.has(g.id) && proven.has('WARM_SHORTFALL')) return { guestId: g.id, reason: 'Must sit warm, and warm chairs are full.', proven: true };
      if (proven.has('NO_TABLES')) return { guestId: g.id, reason: 'There are no open chairs.', proven: true };
      if (proven.has('CAPACITY_SHORTFALL')) return { guestId: g.id, reason: `The layout is ${dx.numbers.unitsNeeded - dx.numbers.unitsAvailable} chair(s) short overall.`, proven: true };
      return { guestId: g.id, reason: 'The search did not find a chair that keeps every mandatory rule. This is not proven impossible — try more effort, an extra row, or relaxing a rule.', proven: false };
    });

  // ---------- 4. metrics ----------
  const elders = { total: 0, warm: 0, normal: 0, draughty: 0, unseated: 0 };
  const wheelchair = { total: 0, compliant: 0, unseated: 0 };
  let seatUnitsUsed = 0;
  const fam = new Map<string, Guest[]>();
  for (const g of attending) {
    const s = seated.get(g.id);
    if (s) seatUnitsUsed += unitsOf(g.id);
    if (g.tags.includes('elder')) {
      elders.total++;
      if (s) elders[zoneOf(g.id)]++;
      else elders.unseated++;
    }
    if (isWheelchair(g)) {
      wheelchair.total++;
      if (!s) wheelchair.unseated++;
      else if (isVerifiedAccessible(s)) wheelchair.compliant++;
    }
    const k = familyKey(g);
    if (!fam.has(k)) fam.set(k, []);
    fam.get(k)!.push(g);
  }
  const warmRequests = { total: 0, met: 0, unseated: 0 };
  for (const r of rules)
    if (r.type === 'warm') {
      warmRequests.total++;
      if (!seated.has(r.guest)) warmRequests.unseated++;
      else if (zoneOf(r.guest) === 'warm') warmRequests.met++;
    }
  const families = { total: 0, together: 0, split: 0, intentionallySeparated: 0, unavoidableSplit: 0, partlyUnseated: 0 };
  const apart = rules.filter((r): r is Pairwise => r.type === 'apart');
  for (const members of fam.values()) {
    if (members.length < 2) continue;
    families.total++;
    const ids = members.map((m) => m.id);
    const cl = clusters(ids);
    const parts = new Set(cl.values()).size;
    if (cl.size === ids.length && parts === 1) {
      families.together++;
      continue;
    }
    families.split++;
    if (cl.size < ids.length) families.partlyUnseated++;
    const set = new Set(ids);
    const byRule = apart.some((a) => set.has(a.a) && set.has(a.b));
    if (byRule) families.intentionallySeparated++;
    if (parts > 1)
      soft.push({
        code: byRule ? 'FAMILY_SPLIT_RULE' : 'FAMILY_SPLIT',
        message: `${members[0].family} family (${members.length}) sits in ${parts} separate groups${byRule ? ' because of a keep-apart rule' : ''}.`,
        guests: ids,
      });
  }
  const previous = opts.previous ?? input.previous;
  const metrics: Metrics = {
    attending: attending.length,
    assigned: seated.size,
    unseated: attending.length - seated.size,
    coverage: attending.length ? seated.size / attending.length : 1,
    seatUnitsUsed,
    seatUnitsAvailable: dx.numbers.unitsAvailable,
    elders,
    warmRequests,
    wheelchair,
    families,
    constraints: counts,
    stability: previous ? stabilityOf(attending, new Map([...seated].map(([g, c]) => [g, c.id])), previous) : undefined,
  };

  const valid = hard.length === 0;
  const status: PlanStatus = !valid ? 'INVALID_INPUT' : !unseated.length ? 'FEASIBLE_COMPLETE' : !seated.size && attending.length ? 'NO_FEASIBLE_PLAN_FOUND' : 'FEASIBLE_INCOMPLETE';
  const venue: Violation[] = [
    ...dx.venue,
    { code: 'COMFORT_ESTIMATE', message: 'Warm / normal / draughty zones are estimates from heater and entrance positions, not temperature readings. Walk the venue before the event.' },
  ];
  return { valid, status, hard, unseated, venue, soft, warnings: dx.warnings, contradictions: dx.contradictions, metrics };
}
