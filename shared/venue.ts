/**
 * Venue model: floor plan, heaters, entrances and an explainable *relative* comfort score.
 *
 * The comfort score is an estimate on a 0–100 scale built from three factors the planner can see
 * and change. It is NOT a temperature reading and does not replace checking the venue.
 *   base (60)
 *   − open-air exposure (15) when the venue is open-air and the table is not covered
 *   − entrance draught: up to 45 per active entrance, falling linearly to 0 at its radius
 *   + heater warmth: up to 40 per active heater, falling linearly to 0 at its radius (total capped at +45)
 * Zone: score ≥ 65 → warm, ≥ 45 → normal, else draughty. A planner override always wins.
 */
import type { Table, Venue, VenueFeature, Zone } from './types';

export const COMFORT = {
  base: 60,
  openAirPenalty: 15,
  entranceMax: 45,
  heaterMax: 40,
  heaterCap: 45,
  warmAt: 65,
  normalAt: 45,
} as const;

export const CELL_W = 160;
export const CELL_H = 140;
export const MARGIN_X = 100;
export const STAGE_H = 90;

export interface ComfortBreakdown {
  score: number;
  zone: Zone;
  computedZone: Zone;
  overridden: boolean;
  factors: { base: number; openAir: number; entrance: number; heaters: number };
  nearestHeaterId?: string;
}

const dist = (ax: number, ay: number, bx: number, by: number) => Math.hypot(ax - bx, ay - by);

export function tableXY(t: Table): { x: number; y: number } {
  return {
    x: t.x ?? MARGIN_X + t.col * CELL_W,
    y: t.y ?? STAGE_H + 80 + t.row * CELL_H,
  };
}

export function zoneFor(score: number): Zone {
  return score >= COMFORT.warmAt ? 'warm' : score >= COMFORT.normalAt ? 'normal' : 'draughty';
}

export function comfortOf(table: Table, venue: Venue): ComfortBreakdown {
  const { x, y } = tableXY(table);
  const openAir = venue.openAir && table.covered === false ? -COMFORT.openAirPenalty : 0;
  let entrance = 0;
  let heaters = 0;
  let nearestHeaterId: string | undefined;
  let nearest = Infinity;
  for (const f of venue.features) {
    if (!f.active || f.radius <= 0) continue;
    const d = dist(x, y, f.x, f.y);
    const k = Math.max(0, 1 - d / f.radius);
    if (f.type === 'entrance') entrance -= COMFORT.entranceMax * k;
    if (f.type === 'heater') {
      heaters += COMFORT.heaterMax * k;
      if (k > 0 && d < nearest) {
        nearest = d;
        nearestHeaterId = f.id;
      }
    }
  }
  heaters = Math.min(COMFORT.heaterCap, heaters);
  const raw = COMFORT.base + openAir + entrance + heaters;
  const score = Math.round(Math.max(0, Math.min(100, raw)));
  const computedZone = zoneFor(score);
  const overridden = !!table.zoneOverride;
  return {
    score,
    zone: table.zoneOverride ?? computedZone,
    computedZone,
    overridden,
    factors: { base: COMFORT.base, openAir, entrance: Math.round(entrance), heaters: Math.round(heaters) },
    nearestHeaterId,
  };
}

/** Accessibility counts only when the planner says it's accessible AND someone verified it. */
export const isVerifiedAccessible = (t: Table) => !!t.accessible && t.accessVerified === true && wheelchairSpacesOf(t) > 0;
export const wheelchairSpacesOf = (t: Table) => (t.wheelchairSpaces ?? (t.accessible ? 2 : 0));
export const isActive = (t: Table) => t.active !== false;

/**
 * Tables as the solver and validator see them: only active tables, with the effective zone
 * (computed comfort zone unless overridden; the v1 `zone` field when there is no venue model).
 */
export function effectiveTables(tables: Table[], venue?: Venue): Table[] {
  return tables.filter(isActive).map((t) => ({ ...t, zone: venue ? comfortOf(t, venue).zone : t.zone }));
}

/** Rows of round tables. Row 0 is nearest the stage; the back row is by the entrance. */
export function generateHall(count: number, capacity: number, perRow = 6, opts: { verifiedAccess?: boolean } = {}): Table[] {
  const rows = Math.max(1, Math.ceil(count / perRow));
  const tables: Table[] = [];
  for (let k = 0; k < count; k++) {
    const row = Math.floor(k / perRow);
    const col = k % perRow;
    const lastRow = row === rows - 1 && rows > 2;
    const zone: Zone = lastRow ? 'draughty' : row <= 1 || (col > 0 && col < perRow - 1) ? 'warm' : 'normal';
    const accessible = col === 0 || col === perRow - 1; // aisle ends
    tables.push({
      id: `T${k + 1}`,
      name: `Table ${k + 1}`,
      capacity,
      zone,
      nearStage: row === 0,
      accessible,
      accessVerified: accessible ? !!opts.verifiedAccess : false,
      wheelchairSpaces: accessible ? 2 : 0,
      active: true,
      covered: true,
      row,
      col,
      x: MARGIN_X + col * CELL_W,
      y: STAGE_H + 80 + row * CELL_H,
    });
  }
  return tables;
}

/** A winter venue around a generated hall: stage at the top, gate at the bottom, heaters between columns. */
export function generateVenue(tables: Table[], opts: { heaters?: number; openAir?: boolean } = {}): Venue {
  const maxCol = Math.max(0, ...tables.map((t) => t.col));
  const maxRow = Math.max(0, ...tables.map((t) => t.row));
  const width = MARGIN_X * 2 + maxCol * CELL_W;
  const height = STAGE_H + 80 + maxRow * CELL_H + 150;
  const features: VenueFeature[] = [
    { id: 'gate', type: 'entrance', x: width / 2, y: height, radius: 330, active: true, label: 'Main gate' },
  ];
  // Heaters in the aisles between columns, every other row, starting near the stage.
  const want = opts.heaters ?? 6;
  const cols = [MARGIN_X + 1.5 * CELL_W, MARGIN_X + (maxCol - 1.5) * CELL_W];
  let n = 0;
  for (let r = 0.5; r <= maxRow && n < want; r += 2) {
    for (const cx of cols) {
      if (n >= want) break;
      n++;
      features.push({ id: `H${n}`, type: 'heater', x: cx, y: STAGE_H + 80 + r * CELL_H, radius: 300, active: true, label: `Heater ${n}` });
    }
  }
  return {
    width,
    height,
    openAir: !!opts.openAir,
    stage: { x: width / 2 - 180, y: 10, w: 360, h: STAGE_H - 20 },
    features,
  };
}
