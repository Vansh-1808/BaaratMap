/**
 * Independent feasibility validator.
 *
 * It does NOT import the optimizer. It checks any assignment (from our solver, a manual edit,
 * a saved plan or a forged client request) against the input and computes the metrics.
 * Publication is allowed only when status === 'FEASIBLE_COMPLETE'.
 */
import type { Guest, Metrics, PlanStatus, SolveInput, UnseatedGuest, ValidationReport, Violation } from './types';
import { priorityOf } from './types';
import { diagnose, activeRules, type Diagnosis } from './diagnose';
import { effectiveTables, isVerifiedAccessible, wheelchairSpacesOf } from './venue';
import { isChairMode } from './chairs';
import { validateChairs } from './chair-validate';
import { attendingGuests, familyKey, isWheelchair, seatUnitsOf } from './units';

export function validateAssignment(
  input: SolveInput,
  assignment: Record<string, string>,
  opts: { diagnosis?: Diagnosis; previous?: Record<string, string> } = {},
): ValidationReport {
  if (isChairMode(input)) return validateChairs(input, assignment, opts);
  const { settings } = input;
  const dx = opts.diagnosis ?? diagnose(input);
  const allGuests = new Map(input.guests.map((g) => [g.id, g]));
  const attending = attendingGuests(input.guests, settings.includeMaybe);
  const attendingIds = new Set(attending.map((g) => g.id));
  const tables = effectiveTables(input.tables, input.venue);
  const tById = new Map(tables.map((t) => [t.id, t]));
  const anyTable = new Map(input.tables.map((t) => [t.id, t]));
  const name = (id: string) => allGuests.get(id)?.name ?? id;
  const tname = (id: string) => anyTable.get(id)?.name ?? id;

  const hard: Violation[] = [];
  const soft: Violation[] = [];

  // ---------- 1. every assignment entry is a known, attending guest at a known, active table ----------
  const seated = new Map<string, string>();
  for (const [gid, tid] of Object.entries(assignment ?? {})) {
    if (!allGuests.has(gid)) {
      hard.push({ code: 'UNKNOWN_GUEST', message: `Plan seats an unknown guest id "${gid}".`, guests: [gid] });
      continue;
    }
    if (!attendingIds.has(gid)) {
      hard.push({ code: 'NOT_ATTENDING', message: `${name(gid)} is not attending (RSVP ${allGuests.get(gid)!.rsvp}) but has a seat.`, guests: [gid], tables: [tid] });
      continue;
    }
    if (!tById.has(tid)) {
      hard.push({
        code: anyTable.has(tid) ? 'TABLE_INACTIVE' : 'UNKNOWN_TABLE',
        message: `${name(gid)} is seated at ${anyTable.has(tid) ? `${tname(tid)}, which is closed` : `unknown table "${tid}"`}.`,
        guests: [gid],
        tables: [tid],
      });
      continue;
    }
    seated.set(gid, tid);
  }

  // ---------- 2. capacity and wheelchair spaces ----------
  const load = new Map<string, number>();
  const wheels = new Map<string, number>();
  for (const [gid, tid] of seated) {
    const g = allGuests.get(gid)!;
    load.set(tid, (load.get(tid) ?? 0) + seatUnitsOf(g, settings));
    if (isWheelchair(g)) wheels.set(tid, (wheels.get(tid) ?? 0) + 1);
  }
  for (const t of tables) {
    const l = load.get(t.id) ?? 0;
    if (l > t.capacity) hard.push({ code: 'OVER_CAPACITY', message: `${t.name} is over capacity: ${l}/${t.capacity} seat units.`, tables: [t.id] });
    const w = wheels.get(t.id) ?? 0;
    if (w > wheelchairSpacesOf(t) && isVerifiedAccessible(t))
      hard.push({ code: 'WHEELCHAIR_SPACES', message: `${t.name} has ${w} wheelchair users but only ${wheelchairSpacesOf(t)} wheelchair space(s).`, tables: [t.id] });
  }
  for (const [gid, tid] of seated) {
    const g = allGuests.get(gid)!;
    const t = tById.get(tid)!;
    if (isWheelchair(g) && !isVerifiedAccessible(t)) {
      hard.push({
        code: 'ACCESS',
        message: `${g.name} uses a wheelchair but ${t.name} has no ${t.accessible ? 'verified ' : ''}accessible space.`,
        guests: [gid],
        tables: [tid],
      });
    }
  }

  // ---------- 3. rules ----------
  const rules = activeRules(input);
  let hardTotal = 0;
  let hardMet = 0;
  let softTotal = 0;
  let softMet = 0;
  for (const c of rules) {
    const hardRule = priorityOf(c) === 'hard';
    let met = true;
    let msg = '';
    const ids = c.type === 'apart' || c.type === 'together' ? [c.a, c.b] : [c.guest];
    if (c.type === 'apart') {
      const ta = seated.get(c.a);
      met = !(ta && ta === seated.get(c.b));
      msg = `${name(c.a)} and ${name(c.b)} must be apart but share ${tname(ta ?? '')}.`;
    } else if (c.type === 'together') {
      const ta = seated.get(c.a);
      const tb = seated.get(c.b);
      met = ta !== undefined && ta === tb;
      if (!met && hardRule && ta === undefined && tb === undefined) met = true; // both unseated: rule not broken, guests reported unseated
      msg = `${name(c.a)} and ${name(c.b)} ${hardRule ? 'must' : 'wanted to'} sit together but ${ta && tb ? `are at ${tname(ta)} and ${tname(tb)}` : 'one of them has no seat'}.`;
    } else {
      const t = seated.get(c.guest);
      if (t === undefined) {
        met = !hardRule ? false : true; // unseated guests are reported separately
        if (!hardRule) msg = `${name(c.guest)} has no seat, so their ${c.type === 'warm' ? 'warm seat' : c.type === 'pin' ? 'locked table' : 'near-stage'} wish is unmet.`;
      } else if (c.type === 'warm') {
        met = tById.get(t)!.zone === 'warm';
        msg = `${name(c.guest)} ${hardRule ? 'must' : 'asked to'} sit warm but ${tname(t)} is ${tById.get(t)!.zone} (estimated).`;
      } else if (c.type === 'nearStage') {
        met = !!tById.get(t)!.nearStage;
        msg = `${name(c.guest)} ${hardRule ? 'must' : 'asked to'} be near the stage but is at ${tname(t)}.`;
      } else {
        met = t === c.table;
        msg = `${name(c.guest)} is locked to ${tname(c.table)} but is at ${tname(t)}.`;
      }
    }
    if (hardRule) {
      hardTotal++;
      if (met) hardMet++;
      else hard.push({ code: `RULE_${c.type.toUpperCase()}`, message: msg, guests: ids, constraintId: c.id });
    } else {
      softTotal++;
      if (met) softMet++;
      else soft.push({ code: `PREF_${c.type.toUpperCase()}`, message: msg, guests: ids, constraintId: c.id });
    }
  }

  // ---------- 4. unseated guests and their reasons ----------
  const unseated: UnseatedGuest[] = [];
  const provenCodes = new Set(dx.proven.map((p) => p.code));
  for (const g of attending) {
    if (seated.has(g.id)) continue;
    let reason = dx.guestReasons.get(g.id);
    let proven = !!reason;
    if (!reason && isWheelchair(g) && (provenCodes.has('ACCESS_SHORTFALL') || provenCodes.has('ACCESS_CAPACITY'))) {
      reason = `Not enough verified wheelchair-accessible space (${dx.numbers.wheelchairUsers} users, ${dx.numbers.verifiedWheelchairSpaces} verified spaces).`;
      proven = true;
    }
    if (!reason && rules.some((c) => c.type === 'warm' && c.guest === g.id && priorityOf(c) === 'hard') && provenCodes.has('WARM_SHORTFALL')) {
      reason = 'Must sit warm, and warm tables are full.';
      proven = true;
    }
    if (!reason && (provenCodes.has('CAPACITY_SHORTFALL') || provenCodes.has('NO_TABLES'))) {
      reason = provenCodes.has('NO_TABLES')
        ? 'There are no active tables.'
        : `The venue is ${dx.numbers.unitsNeeded - dx.numbers.unitsAvailable} seat unit(s) short overall.`;
      proven = true;
    }
    if (!reason) {
      reason = 'The search did not find a seat that keeps every mandatory rule. This is not proven impossible — try more effort, an extra table, or relaxing a rule.';
    }
    unseated.push({ guestId: g.id, reason, proven });
  }

  // ---------- 5. metrics ----------
  const metrics = computeMetrics(input, seated, tables, rules, { hardTotal, hardMet, softTotal, softMet }, opts.previous ?? input.previous);

  // soft notes for split families
  const famSoft = familySplitNotes(input, seated, tables, rules);
  soft.push(...famSoft);

  const valid = hard.length === 0;
  let status: PlanStatus;
  if (!valid) status = 'INVALID_INPUT';
  else if (unseated.length === 0) status = 'FEASIBLE_COMPLETE';
  else if (seated.size === 0 && attending.length > 0) status = 'NO_FEASIBLE_PLAN_FOUND';
  else status = 'FEASIBLE_INCOMPLETE';

  const venue: Violation[] = [
    ...dx.venue,
    { code: 'COMFORT_ESTIMATE', message: 'Warm / normal / draughty zones are estimates from heater and entrance positions, not temperature readings. Walk the venue before the event.' },
  ];

  return { valid, status, hard, unseated, venue, soft, warnings: dx.warnings, contradictions: dx.contradictions, metrics };
}

/** Who kept their seat compared with an earlier plan. Same definition in Table Mode and Chair Mode. */
export function stabilityOf(attending: Guest[], seated: Map<string, string>, previous: Record<string, string>): NonNullable<Metrics['stability']> {
  const attendingIds = new Set(attending.map((g) => g.id));
  const s = { previouslySeated: 0, retained: 0, relocated: 0, newlyUnseated: 0, newArrivals: 0, cancelled: 0 };
  for (const [gid, tid] of Object.entries(previous)) {
    if (!attendingIds.has(gid)) {
      s.cancelled++;
      continue;
    }
    s.previouslySeated++;
    const now = seated.get(gid);
    if (now === undefined) s.newlyUnseated++;
    else if (now === tid) s.retained++;
    else s.relocated++;
  }
  s.newArrivals = attending.filter((g) => !(g.id in previous)).length;
  return { ...s, retentionRate: s.previouslySeated ? s.retained / s.previouslySeated : null };
}

function computeMetrics(
  input: SolveInput,
  seated: Map<string, string>,
  tables: ReturnType<typeof effectiveTables>,
  rules: ReturnType<typeof activeRules>,
  c: Metrics['constraints'],
  previous?: Record<string, string>,
): Metrics {
  const { settings } = input;
  const attending = attendingGuests(input.guests, settings.includeMaybe);
  const tById = new Map(tables.map((t) => [t.id, t]));
  const zoneOf = (gid: string) => tById.get(seated.get(gid)!)!.zone;

  const elders = { total: 0, warm: 0, normal: 0, draughty: 0, unseated: 0 };
  const wheelchair = { total: 0, compliant: 0, unseated: 0 };
  let seatUnitsUsed = 0;
  for (const g of attending) {
    const s = seated.has(g.id);
    if (s) seatUnitsUsed += seatUnitsOf(g, settings);
    if (g.tags.includes('elder')) {
      elders.total++;
      if (!s) elders.unseated++;
      else elders[zoneOf(g.id)]++;
    }
    if (isWheelchair(g)) {
      wheelchair.total++;
      if (!s) wheelchair.unseated++;
      else if (isVerifiedAccessible(tById.get(seated.get(g.id)!)!)) wheelchair.compliant++;
    }
  }
  const warmRequests = { total: 0, met: 0, unseated: 0 };
  for (const r of rules) {
    if (r.type !== 'warm') continue;
    warmRequests.total++;
    if (!seated.has(r.guest)) warmRequests.unseated++;
    else if (zoneOf(r.guest) === 'warm') warmRequests.met++;
  }

  const fam = new Map<string, string[]>();
  for (const g of attending) {
    const k = familyKey(g);
    if (!fam.has(k)) fam.set(k, []);
    fam.get(k)!.push(g.id);
  }
  const maxCap = Math.max(0, ...tables.map((t) => t.capacity));
  const families = { total: 0, together: 0, split: 0, intentionallySeparated: 0, unavoidableSplit: 0, partlyUnseated: 0 };
  const apartHard = rules.filter((r) => r.type === 'apart') as Extract<(typeof rules)[number], { type: 'apart' }>[];
  const byId = new Map(input.guests.map((g) => [g.id, g]));
  for (const members of fam.values()) {
    if (members.length < 2) continue;
    families.total++;
    const ts = new Set(members.map((m) => seated.get(m)));
    const allSeated = members.every((m) => seated.has(m));
    if (allSeated && ts.size === 1) {
      families.together++;
      continue;
    }
    families.split++;
    if (!allSeated) families.partlyUnseated++;
    const set = new Set(members);
    if (apartHard.some((a) => set.has(a.a) && set.has(a.b))) families.intentionallySeparated++;
    else if (members.reduce((s, m) => s + seatUnitsOf(byId.get(m)!, settings), 0) > maxCap) families.unavoidableSplit++;
  }

  const stability = previous ? stabilityOf(attending, seated, previous) : undefined;

  return {
    attending: attending.length,
    assigned: seated.size,
    unseated: attending.length - seated.size,
    coverage: attending.length ? seated.size / attending.length : 1,
    seatUnitsUsed,
    seatUnitsAvailable: tables.reduce((s, t) => s + t.capacity, 0),
    elders,
    warmRequests,
    wheelchair,
    families,
    constraints: c,
    stability,
  };
}

function familySplitNotes(
  input: SolveInput,
  seated: Map<string, string>,
  tables: ReturnType<typeof effectiveTables>,
  rules: ReturnType<typeof activeRules>,
): Violation[] {
  const out: Violation[] = [];
  const attending = attendingGuests(input.guests, input.settings.includeMaybe);
  const tname = new Map(tables.map((t) => [t.id, t.name]));
  const fam = new Map<string, typeof attending>();
  for (const g of attending) {
    const k = familyKey(g);
    if (!fam.has(k)) fam.set(k, []);
    fam.get(k)!.push(g);
  }
  const maxCap = Math.max(0, ...tables.map((t) => t.capacity));
  for (const members of fam.values()) {
    if (members.length < 2) continue;
    const used = [...new Set(members.map((m) => seated.get(m.id)).filter((x): x is string => !!x))];
    if (used.length <= 1 && members.every((m) => seated.has(m.id))) continue;
    if (used.length <= 1) continue; // only partly unseated; reported in unseated list
    const ids = new Set(members.map((m) => m.id));
    const where = used.map((t) => tname.get(t) ?? t).join(', ');
    const label = members[0].family;
    if (rules.some((r) => r.type === 'apart' && ids.has(r.a) && ids.has(r.b))) {
      out.push({ code: 'FAMILY_SPLIT_RULE', message: `${label} family is split across ${where} because of a keep-apart rule.`, guests: [...ids], tables: used });
    } else if (members.length > maxCap) {
      out.push({ code: 'FAMILY_TOO_BIG', message: `${label} family (${members.length}) is larger than one table — seated across ${where}.`, guests: [...ids], tables: used });
    } else {
      out.push({ code: 'FAMILY_SPLIT', message: `${label} family (${members.length}) is split across ${where}.`, guests: [...ids], tables: used });
    }
  }
  return out;
}
