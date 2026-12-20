/**
 * Chair Mode geometry: rows of numbered chairs facing the stage.
 *
 * This file only says where chairs are and what "next to" or "too close" means. It makes no seating
 * decisions, so the optimizer (chair-solver.ts) and the validator (chair-validate.ts) can both use it
 * without one depending on the other.
 *
 * A chair is exposed to the rest of the app as a `Table` with one seat (id "c:A12", name "A12"), so
 * plans, versions, locks and change lists keep one format: guestId -> seat id. The "c:" prefix keeps
 * chair ids apart from table ids ("T1" is a table, "c:T1" is row T, chair 1).
 */
import type { ChairLayout, SolveInput, Table, Venue } from './types';
import { LIMITS } from './types';

export const UNITS_PER_METRE = 60;
export const CHAIR_W = 30; // 0.5 m
export const ROW_H = 54; // 0.9 m from row to row
const LEFT = 110; // walkway plus row letters
const TOP = 170;

export const isChairMode = (input: Pick<SolveInput, 'seating'>): boolean => input.seating?.mode === 'chair' && !!input.seating.chairs;
export const isChairId = (id: string) => id.startsWith('c:');

export function rowLabel(row: number): string {
  return row < 26 ? String.fromCharCode(65 + row) : String.fromCharCode(64 + Math.floor(row / 26)) + String.fromCharCode(65 + (row % 26));
}
export const chairName = (row: number, col: number) => `${rowLabel(row)}${col + 1}`;

export function parseChair(idOrName: string): { row: number; col: number } | null {
  const m = /^(?:c:)?([A-Za-z]{1,2})\s*([1-9]\d?)$/.exec(idOrName.trim());
  if (!m) return null;
  const l = m[1].toUpperCase();
  const row = l.length === 1 ? l.charCodeAt(0) - 65 : (l.charCodeAt(0) - 64) * 26 + l.charCodeAt(1) - 65;
  return { row, col: Number(m[2]) - 1 };
}
export function chairExists(l: ChairLayout, id: string): boolean {
  const p = isChairId(id) ? parseChair(id) : null;
  return !!p && p.row < l.rows && p.col < l.perRow;
}
/** "Row A, Chair 12" for a chair, the table's own name otherwise. */
export function seatLabel(id: string, tables: Table[]): string {
  const p = isChairId(id) ? parseChair(id) : null;
  return p ? `Row ${rowLabel(p.row)}, Chair ${p.col + 1}` : tables.find((t) => t.id === id)?.name ?? id;
}

/** First and last column of each section; aisles split a row as evenly as possible. */
export function sectionsOf(l: Pick<ChairLayout, 'perRow' | 'aisles'>): Array<{ start: number; end: number }> {
  const k = Math.min(l.aisles, l.perRow - 1) + 1;
  const out: Array<{ start: number; end: number }> = [];
  for (let s = 0; s < k; s++) out.push({ start: Math.round((s * l.perRow) / k), end: Math.round(((s + 1) * l.perRow) / k) - 1 });
  return out;
}

export interface Chair extends Table {
  section: number;
  secStart: number;
  secEnd: number;
  reserved: boolean;
}

export interface ChairGrid {
  layout: ChairLayout;
  chairs: Chair[]; // index = row * perRow + col, including unavailable chairs
  byId: Map<string, number>;
}

const cache = new WeakMap<ChairLayout, ChairGrid>();

export function chairGrid(l: ChairLayout): ChairGrid {
  const hit = cache.get(l);
  if (hit) return hit;
  const sections = sectionsOf(l);
  const gone = new Set(l.unavailable);
  const held = new Set(l.reserved);
  const acc = new Set(l.accessible);
  const ver = new Set(l.verified);
  const chairs: Chair[] = [];
  for (let row = 0; row < l.rows; row++)
    sections.forEach((s, section) => {
      for (let col = s.start; col <= s.end; col++) {
        const name = chairName(row, col);
        const accessible = acc.has(name);
        chairs.push({
          id: `c:${name}`,
          name,
          capacity: 1,
          zone: 'normal',
          nearStage: row < l.nearRows,
          accessible,
          accessVerified: accessible && ver.has(name),
          wheelchairSpaces: accessible ? 1 : 0,
          active: !gone.has(name),
          row,
          col,
          x: LEFT + col * CHAIR_W + section * l.aisleWidth * UNITS_PER_METRE,
          y: TOP + row * ROW_H,
          section,
          secStart: s.start,
          secEnd: s.end,
          reserved: held.has(name),
        });
      }
    });
  const grid = { layout: l, chairs, byId: new Map(chairs.map((c, i) => [c.id, i])) };
  cache.set(l, grid);
  return grid;
}

/** The seats of the mode in use: the event's tables, or the chairs derived from the layout. */
export const seatsOf = (input: Pick<SolveInput, 'tables' | 'seating'>): Table[] =>
  isChairMode(input) ? chairGrid(input.seating!.chairs!).chairs : input.tables;

/**
 * Chairs a guest takes up: their own plus the clearance beside it (a wheelchair user takes two by
 * default). Clearance runs away from the aisle, inside the same section. Null when it does not fit.
 */
export function footprint(c: Pick<Chair, 'col' | 'secStart' | 'secEnd'>, units: number): { from: number; to: number } | null {
  if (units <= 1) return { from: c.col, to: c.col };
  const left = c.col === c.secEnd && c.col !== c.secStart;
  const from = left ? c.col - units + 1 : c.col;
  const to = left ? c.col : c.col + units - 1;
  return from < c.secStart || to > c.secEnd ? null : { from, to };
}

/** Side by side with nobody and no empty chair between, or directly behind, in the same section. */
export function touching(a: Chair, unitsA: number, b: Chair, unitsB: number): boolean {
  if (a.section !== b.section) return false;
  const fa = footprint(a, unitsA);
  const fb = footprint(b, unitsB);
  if (!fa || !fb) return false;
  if (a.row === b.row) return fa.to + 1 === fb.from || fb.to + 1 === fa.from;
  return Math.abs(a.row - b.row) === 1 && fa.from <= fb.to && fb.from <= fa.to;
}

/** Keep-apart distance: enough rows OR enough chair-widths sideways. */
export function farEnough(a: Chair, b: Chair, l: Pick<ChairLayout, 'apartRows' | 'apartChairs'>): boolean {
  return Math.abs(a.row - b.row) >= l.apartRows || Math.abs(a.x! - b.x!) >= l.apartChairs * CHAIR_W - 0.01;
}

/** Chairs beside an aisle or side walkway: the only places a wheelchair space may go. */
export const isAisleSeat = (c: Pick<Chair, 'col' | 'secStart' | 'secEnd'>) => c.col === c.secStart || c.col === c.secEnd;

/** Walkways in order: the left edge, each aisle, the right edge, with the wheelchair spaces beside them. */
export function walkways(l: ChairLayout): Array<{ index: number; label: string; spaces: string[] }> {
  const secs = sectionsOf(l);
  const acc = l.accessible.map((n) => ({ n, col: parseChair(n)!.col }));
  return Array.from({ length: secs.length + 1 }, (_, index) => {
    const cols = [secs[index - 1]?.end, secs[index]?.start];
    return {
      index,
      label: index === 0 ? 'Left walkway' : index === secs.length ? 'Right walkway' : `Aisle ${index} (between chairs ${cols[0]! + 1} and ${cols[1]! + 1})`,
      spaces: acc.filter((a) => cols.includes(a.col)).map((a) => a.n),
    };
  });
}

/**
 * Suggested places for `count` wheelchair spaces: section ends, front rows first. Always UNVERIFIED.
 * One space per section and row where possible, so two clearances never collide.
 */
export function suggestSpaces(l: Pick<ChairLayout, 'rows' | 'perRow' | 'aisles' | 'unavailable' | 'reserved'>, count: number): string[] {
  const secs = sectionsOf(l);
  const skip = new Set([...l.unavailable, ...l.reserved]);
  const out: string[] = [];
  for (const second of [false, true])
    for (let row = 0; row < l.rows; row++)
      for (let s = 0; s < secs.length; s++) {
        if (out.length >= count) return out;
        const { start, end } = secs[s];
        const aisleFirst = (s + row) % 2 === 0;
        const col = aisleFirst !== second ? end : start;
        const name = chairName(row, col);
        if (!skip.has(name) && !out.includes(name)) out.push(name);
      }
  return out;
}

export function makeChairLayout(opts: Partial<ChairLayout> & { rows: number; perRow: number }, spaces = 4): ChairLayout {
  const perRow = Math.max(1, Math.min(LIMITS.maxChairsPerRow, Math.round(opts.perRow)));
  const rows = Math.max(1, Math.min(LIMITS.maxChairRows, Math.floor(LIMITS.maxChairs / perRow), Math.round(opts.rows)));
  const base: ChairLayout = {
    aisles: 1,
    aisleWidth: 1.5,
    stage: 'centre',
    nearRows: 3,
    apartRows: 2,
    apartChairs: 5,
    unavailable: [],
    reserved: [],
    accessible: [],
    verified: [],
    ...opts,
    rows,
    perRow,
  };
  base.aisles = Math.max(0, Math.min(base.aisles, perRow - 1, 8));
  if (!opts.accessible) base.accessible = suggestSpaces(base, spaces);
  return tidyLayout(base);
}

/** Drop chair names that no longer exist or no longer qualify after a change of shape. */
export function tidyLayout(l: ChairLayout): ChairLayout {
  const secs = sectionsOf(l);
  const exists = (n: string) => chairExists(l, `c:${n}`);
  const uniq = (xs: string[]) => [...new Set(xs)].filter(exists);
  const ends = new Set(secs.flatMap((s) => [s.start, s.end]));
  const accessible = uniq(l.accessible).filter((n) => ends.has(parseChair(n)!.col));
  const acc = new Set(accessible);
  const unavailable = uniq(l.unavailable);
  const gone = new Set(unavailable);
  return { ...l, unavailable, reserved: uniq(l.reserved).filter((n) => !gone.has(n)), accessible, verified: uniq(l.verified).filter((n) => acc.has(n)) };
}

export function chairBlockSize(l: ChairLayout): { width: number; height: number } {
  const width = LEFT * 2 + (l.perRow - 1) * CHAIR_W + (sectionsOf(l).length - 1) * l.aisleWidth * UNITS_PER_METRE;
  return { width: Math.max(420, Math.round(width)), height: TOP + (l.rows - 1) * ROW_H + 130 };
}

export function stageFor(l: ChairLayout, width: number): Venue['stage'] {
  const w = Math.min(360, width - 60);
  const x = l.stage === 'left' ? 30 : l.stage === 'right' ? width - w - 30 : (width - w) / 2;
  return { x: Math.round(x), y: 10, w, h: 70 };
}

/** A floor plan around a chair block: stage in front, gate at the back, heaters along both sides and the aisles. */
export function generateChairVenue(l: ChairLayout, opts: { heaters?: number; openAir?: boolean } = {}): Venue {
  const { width, height } = chairBlockSize(l);
  const perLine = width > 900 ? 3 : 2;
  const lines = Math.max(1, Math.round((opts.heaters ?? Math.max(2, Math.min(12, (l.rows * l.perRow) / 90))) / perLine));
  const want = lines * perLine;
  const features: Venue['features'] = [{ id: 'gate', type: 'entrance', x: width / 2, y: height, radius: 520, active: true, label: 'Main gate' }];
  for (let k = 0; k < want; k++) {
    const line = Math.floor(k / perLine);
    const y = TOP + ((line + 0.5) * (l.rows - 1) * ROW_H) / lines;
    const x = perLine === 2 ? (k % 2 ? width - 45 : 45) : [45, width / 2, width - 45][k % 3];
    features.push({ id: `H${k + 1}`, type: 'heater', x: Math.round(x), y: Math.round(y), radius: 320, active: true, label: `Heater ${k + 1}` });
  }
  return { width, height, openAir: !!opts.openAir, stage: stageFor(l, width), features };
}

/** Change the block's shape but keep the planner's heaters and doors; the gate stays on the back wall. */
export function refitVenue(venue: Venue, l: ChairLayout): Venue {
  const { width, height } = chairBlockSize(l);
  const sx = width / venue.width;
  return {
    ...venue,
    width,
    height,
    stage: stageFor(l, width),
    features: venue.features.map((f) => ({ ...f, x: Math.round(f.x * sx), y: f.y >= venue.height - 1 ? height : Math.min(f.y, height) })),
  };
}

export function withChairLayout(input: SolveInput, layout: ChairLayout): SolveInput {
  const chairs = tidyLayout(layout);
  const prev = input.seating?.chairs;
  const reshaped = !prev || prev.rows !== chairs.rows || prev.perRow !== chairs.perRow || prev.aisles !== chairs.aisles || prev.aisleWidth !== chairs.aisleWidth || prev.stage !== chairs.stage;
  return {
    ...input,
    seating: { ...input.seating, mode: 'chair', chairs },
    venue: reshaped && input.venue ? refitVenue(input.venue, chairs) : input.venue,
    // a lock on a chair that no longer exists cannot be kept
    constraints: input.constraints.filter((c) => c.type !== 'pin' || !isChairId(c.table) || chairExists(chairs, c.table)),
  };
}

/** Switch mode. The other mode's tables, chairs, floor plan and locks stay stored and come back on return. */
export function switchMode(input: SolveInput, mode: 'table' | 'chair', fallback: ChairLayout): SolveInput {
  if ((input.seating?.mode ?? 'table') === mode) return input;
  const chairs = input.seating?.chairs ?? fallback;
  const saved = input.seating?.savedVenue;
  return {
    ...input,
    venue: saved ?? (mode === 'chair' ? generateChairVenue(chairs, { openAir: input.venue?.openAir }) : undefined),
    seating: { mode, chairs, savedVenue: input.venue },
  };
}
