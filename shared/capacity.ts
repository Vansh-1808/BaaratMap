/**
 * Capacity check and layout advice for both modes. Pure counting: it never changes the venue.
 * The planner sees the numbers and decides whether to apply a suggestion.
 */
import type { ChairLayout, SolveInput, Table } from './types';
import { diagnose } from './diagnose';
import { isChairMode, makeChairLayout, seatsOf, sectionsOf } from './chairs';
import { isWheelchair, seatUnitsOf } from './units';
import { CELL_H, CELL_W, generateHall, generateVenue, isVerifiedAccessible, MARGIN_X, STAGE_H, tableXY, wheelchairSpacesOf } from './venue';
import { LIMITS } from './types';

/** Suggested spare seats, for late guests and so that families fit without being split. */
export const SPARE = 0.08;

export interface CapacityReport {
  mode: 'table' | 'chair';
  confirmed: number;
  maybe: number;
  maybeIncluded: boolean;
  unitsNeeded: number;
  wheelchairExtra: number; // seat units beyond one per wheelchair user
  unitsAvailable: number;
  spare: number; // negative when short
  wheelchairUsers: number;
  verifiedSpaces: number;
  unverifiedSpaces: number;
  shortSpaces: number; // verified spaces still needed
  /** Proven shortages: no plan can seat everyone until these are fixed. */
  blockers: string[];
  advice: string[];
  recommended: { units: number; tables: { count: number; seats: number; perRow: number; accessible: number }; chairs: ChairLayout };
}

export function recommendChairs(units: number, spaces: number): ChairLayout {
  const perRow = units <= 60 ? 10 : units <= 250 ? 16 : units <= 700 ? 24 : units <= 1400 ? 36 : 48;
  const aisles = Math.max(1, Math.round(perRow / 10) - 1);
  return makeChairLayout({ rows: Math.ceil(units / perRow), perRow, aisles }, spaces);
}

export function capacityReport(input: SolveInput): CapacityReport {
  const { settings } = input;
  const mode = isChairMode(input) ? 'chair' : 'table';
  const dx = diagnose(input);
  const confirmed = input.guests.filter((g) => g.rsvp === 'yes').length;
  const maybe = input.guests.filter((g) => g.rsvp === 'maybe').length;
  const attending = input.guests.filter((g) => g.rsvp === 'yes' || (settings.includeMaybe && g.rsvp === 'maybe'));
  const wheelchairExtra = attending.filter(isWheelchair).reduce((s, g) => s + seatUnitsOf(g, settings) - 1, 0);
  const { unitsNeeded, unitsAvailable, wheelchairUsers, verifiedWheelchairSpaces: verifiedSpaces } = dx.numbers;
  const unverifiedSpaces = seatsOf(input).filter((t) => t.active !== false && t.accessible && !isVerifiedAccessible(t)).reduce((s, t) => s + wheelchairSpacesOf(t), 0);
  const spare = unitsAvailable - unitsNeeded;
  const shortSpaces = Math.max(0, wheelchairUsers - verifiedSpaces);

  const units = Math.ceil(unitsNeeded * (1 + SPARE));
  const spaces = wheelchairUsers ? wheelchairUsers + Math.max(1, Math.ceil(wheelchairUsers * 0.1)) : 2;
  const seats = input.tables.find((t) => t.active !== false)?.capacity || 10;
  const count = Math.max(1, Math.ceil(units / seats));
  const recommended = {
    units,
    tables: { count: Math.min(LIMITS.maxTables, count), seats, perRow: Math.max(4, Math.min(20, Math.round(Math.sqrt(count * 1.2)))), accessible: Math.ceil(spaces / 2) },
    chairs: recommendChairs(units, spaces),
  };

  const advice: string[] = [];
  const perRow = input.seating?.chairs?.perRow ?? 1;
  const more = (u: number) =>
    mode === 'chair' ? `${Math.ceil(u / perRow)} more row${Math.ceil(u / perRow) === 1 ? '' : 's'} of ${perRow}` : `${Math.ceil(u / seats)} more table${Math.ceil(u / seats) === 1 ? '' : 's'} of ${seats}`;
  if (unitsNeeded && spare < 0) advice.push(`Add at least ${more(-spare)} to seat everyone.`);
  else if (unitsNeeded && unitsAvailable < units) advice.push(`Everyone fits, but only ${spare} seat${spare === 1 ? ' is' : 's are'} spare. Adding ${more(units - unitsAvailable)} leaves room for late guests and keeps more families together.`);
  if (shortSpaces) {
    if (unverifiedSpaces) advice.push(`Check the ${unverifiedSpaces} unverified wheelchair space${unverifiedSpaces === 1 ? '' : 's'} on site, then mark them as verified.`);
    if (unverifiedSpaces < shortSpaces) advice.push(`Plan ${shortSpaces - unverifiedSpaces} more wheelchair space${shortSpaces - unverifiedSpaces === 1 ? '' : 's'}.`);
  }
  if (mode === 'chair' && input.seating!.chairs!.accessible.length && input.seating!.chairs!.aisleWidth < 0.9 && sectionsOf(input.seating!.chairs!).length > 1)
    advice.push('The aisles are narrower than 0.9 m. Check that a wheelchair can pass.');

  return {
    mode,
    confirmed,
    maybe,
    maybeIncluded: settings.includeMaybe,
    unitsNeeded,
    wheelchairExtra,
    unitsAvailable,
    spare,
    wheelchairUsers,
    verifiedSpaces,
    unverifiedSpaces,
    shortSpaces,
    blockers: dx.proven.map((p) => p.message),
    advice,
    recommended,
  };
}

/** Adds ordinary tables in new rows behind the last one. Existing tables do not move; the gate stays on the back wall. */
export function addTables(input: SolveInput, count: number, seats: number): SolveInput {
  const per = Math.max(1, ...input.tables.map((t) => t.col + 1));
  const row0 = Math.max(-1, ...input.tables.map((t) => t.row)) + 1;
  const y0 = Math.max(STAGE_H + 80 - CELL_H, ...input.tables.map((t) => tableXY(t).y)) + CELL_H;
  const ids = new Set(input.tables.map((t) => t.id));
  const tables: Table[] = [...input.tables];
  for (let k = 0, n = input.tables.length + 1; k < count && tables.length < LIMITS.maxTables; k++, n++) {
    while (ids.has(`T${n}`)) n++;
    const [row, col] = [Math.floor(k / per), k % per];
    tables.push({ id: `T${n}`, name: `Table ${n}`, capacity: seats, zone: 'normal', nearStage: false, accessible: false, accessVerified: false, wheelchairSpaces: 0, active: true, covered: true, row: row0 + row, col, x: MARGIN_X + col * CELL_W, y: y0 + row * CELL_H });
  }
  const v = input.venue;
  const height = Math.max(v?.height ?? 0, Math.max(...tables.map((t) => tableXY(t).y)) + 150);
  return { ...input, tables, venue: v && { ...v, height, features: v.features.map((f) => (f.y >= v.height - 1 ? { ...f, y: height } : f)) } };
}

/** Replace the tables with a generated hall. Accessible tables start unverified. */
export function rebuildTables(input: SolveInput, r: CapacityReport['recommended']['tables']): SolveInput {
  const tables = generateHall(r.count, r.seats, r.perRow, { verifiedAccess: false });
  let have = tables.filter((t) => t.accessible).length;
  for (const t of tables) if (have < r.accessible && !t.accessible) (t.accessible = true), (t.wheelchairSpaces = 2), have++;
  return { ...input, tables, venue: generateVenue(tables, { heaters: Math.max(2, Math.round(r.count / 7)), openAir: input.venue?.openAir }) };
}
