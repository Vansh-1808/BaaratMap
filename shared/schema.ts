/**
 * Runtime contracts for every boundary: CSV import, UI state, Lambda arguments, saved plans.
 * Invalid input never reaches the solver.
 */
import { z } from 'zod';
import { LIMITS } from './types';
import type { SolveInput } from './types';
import { chairExists } from './chairs';

const id = z.string().trim().min(1, 'id is required').max(64, 'id too long').regex(/^[A-Za-z0-9_.:-]+$/, 'id may only use letters, digits, _ . : -');
const name = z.string().trim().min(1, 'name is required').max(LIMITS.maxNameLength, `name longer than ${LIMITS.maxNameLength} characters`);
const zone = z.enum(['warm', 'normal', 'draughty']);
const priority = z.enum(['hard', 'soft']).optional();
const finite = z.number();

export const GuestSchema = z
  .object({
    id,
    name,
    family: z.string().trim().max(LIMITS.maxNameLength).default(''),
    side: z.enum(['bride', 'groom', 'both']).default('both'),
    tags: z.array(z.enum(['elder', 'wheelchair', 'vip', 'kid'])).max(4).default([]),
    rsvp: z.enum(['yes', 'no', 'maybe']),
    seatUnits: z.number().int().min(1).max(4).optional(),
  })
  .strip();

export const TableSchema = z
  .object({
    id,
    name,
    capacity: z.number().int('capacity must be a whole number').min(0, 'capacity cannot be negative').max(50),
    zone,
    nearStage: z.boolean(),
    accessible: z.boolean(),
    row: z.number().int().min(0).max(200),
    col: z.number().int().min(0).max(200),
    x: finite.min(-10000).max(10000).optional(),
    y: finite.min(-10000).max(10000).optional(),
    wheelchairSpaces: z.number().int().min(0).max(10).optional(),
    accessVerified: z.boolean().optional(),
    active: z.boolean().optional(),
    covered: z.boolean().optional(),
    zoneOverride: zone.nullable().optional(),
  })
  .strip();

const base = { id, priority, note: z.string().max(500).optional() };
export const ConstraintSchema = z.discriminatedUnion('type', [
  z.object({ ...base, type: z.literal('apart'), a: id, b: id }).strip(),
  z.object({ ...base, type: z.literal('together'), a: id, b: id }).strip(),
  z.object({ ...base, type: z.literal('warm'), guest: id }).strip(),
  z.object({ ...base, type: z.literal('nearStage'), guest: id }).strip(),
  z.object({ ...base, type: z.literal('pin'), guest: id, table: id }).strip(),
]);

export const SettingsSchema = z
  .object({
    wheelchairSeats: z.number().int().min(1).max(4),
    keepFamiliesTogether: z.boolean(),
    includeMaybe: z.boolean(),
    seed: z.number().int().min(0).max(2 ** 31 - 1),
    effort: z.number().min(0.1).max(LIMITS.maxEffort),
    maxMs: z.number().int().min(100).max(LIMITS.maxMs).default(8000),
    mode: z.enum(['fresh', 'minDisruption', 'maxComfort']).optional(),
  })
  .strip();

export const VenueSchema = z
  .object({
    width: finite.min(100).max(20000),
    height: finite.min(100).max(20000),
    openAir: z.boolean(),
    stage: z.object({ x: finite, y: finite, w: finite.min(0), h: finite.min(0) }),
    features: z
      .array(
        z.object({
          id,
          type: z.enum(['heater', 'entrance']),
          x: finite,
          y: finite,
          radius: finite.min(0).max(5000),
          active: z.boolean(),
          label: z.string().max(80).optional(),
        }),
      )
      .max(100),
  })
  .strip();

const chairName = z.string().regex(/^[A-Z]{1,2}[1-9][0-9]?$/, 'chair must look like A12');
const chairNames = z.array(chairName).max(LIMITS.maxChairs);
export const ChairLayoutSchema = z
  .object({
    rows: z.number().int().min(1).max(LIMITS.maxChairRows),
    perRow: z.number().int().min(1).max(LIMITS.maxChairsPerRow),
    aisles: z.number().int().min(0).max(8),
    aisleWidth: finite.min(0.5).max(6),
    stage: z.enum(['left', 'centre', 'right']),
    nearRows: z.number().int().min(0).max(LIMITS.maxChairRows),
    apartRows: z.number().int().min(1).max(20),
    apartChairs: z.number().int().min(1).max(40),
    unavailable: chairNames,
    reserved: chairNames,
    accessible: chairNames,
    verified: chairNames,
  })
  .strip()
  .refine((l) => l.rows * l.perRow <= LIMITS.maxChairs, `more than ${LIMITS.maxChairs} chairs`)
  .refine((l) => l.aisles < l.perRow, 'more aisles than chairs in a row');

export const SeatingSchema = z
  .object({ mode: z.enum(['table', 'chair']), chairs: ChairLayoutSchema.optional(), savedVenue: VenueSchema.optional() })
  .strip()
  .refine((s) => s.mode === 'table' || !!s.chairs, 'Chair Mode needs a chair layout');

export const SolveInputSchema = z
  .object({
    guests: z.array(GuestSchema).max(LIMITS.maxGuests, `more than ${LIMITS.maxGuests} guests`),
    tables: z.array(TableSchema).max(LIMITS.maxTables, `more than ${LIMITS.maxTables} tables`),
    constraints: z.array(ConstraintSchema).max(LIMITS.maxConstraints, `more than ${LIMITS.maxConstraints} rules`).default([]),
    settings: SettingsSchema,
    venue: VenueSchema.optional(),
    seating: SeatingSchema.optional(),
    previous: z.record(id, id).optional(),
  })
  .superRefine((v, ctx) => {
    const gids = new Set<string>();
    v.guests.forEach((g, i) => {
      if (gids.has(g.id)) ctx.addIssue({ code: 'custom', path: ['guests', i, 'id'], message: `duplicate guest id "${g.id}"` });
      gids.add(g.id);
    });
    const tids = new Set<string>();
    v.tables.forEach((t, i) => {
      if (tids.has(t.id)) ctx.addIssue({ code: 'custom', path: ['tables', i, 'id'], message: `duplicate table id "${t.id}"` });
      tids.add(t.id);
    });
    const cids = new Set<string>();
    v.constraints.forEach((c, i) => {
      const p = ['constraints', i];
      if (cids.has(c.id)) ctx.addIssue({ code: 'custom', path: [...p, 'id'], message: `duplicate rule id "${c.id}"` });
      cids.add(c.id);
      if (c.type === 'apart' || c.type === 'together') {
        if (!gids.has(c.a)) ctx.addIssue({ code: 'custom', path: [...p, 'a'], message: `rule refers to unknown guest "${c.a}"` });
        if (!gids.has(c.b)) ctx.addIssue({ code: 'custom', path: [...p, 'b'], message: `rule refers to unknown guest "${c.b}"` });
        if (c.a === c.b) ctx.addIssue({ code: 'custom', path: p, message: 'a rule cannot pair a guest with themself' });
      } else {
        if (!gids.has(c.guest)) ctx.addIssue({ code: 'custom', path: [...p, 'guest'], message: `rule refers to unknown guest "${c.guest}"` });
        if (c.type === 'pin' && !tids.has(c.table) && !(v.seating?.chairs && chairExists(v.seating.chairs, c.table))) ctx.addIssue({ code: 'custom', path: [...p, 'table'], message: `pin refers to unknown table "${c.table}"` });
      }
    });
    // previous may legitimately mention removed tables or cancelled/removed guests (emergency repair);
    // those entries are ignored by the solver, so only the format is checked here.
  });

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

export function formatZodError(err: z.ZodError, max = 12): string[] {
  const out = err.issues.slice(0, max).map((i) => `${i.path.length ? i.path.join('.') + ': ' : ''}${i.message}`);
  if (err.issues.length > max) out.push(`…and ${err.issues.length - max} more problem(s)`);
  return out;
}

/** Parse + validate a solve request (object or JSON string, as AppSync may deliver either). */
export function parseSolveInput(raw: unknown): ValidationResult<SolveInput> {
  let v = raw;
  try {
    for (let k = 0; k < 2 && typeof v === 'string'; k++) {
      if ((v as string).length > LIMITS.maxPayloadBytes) return { ok: false, errors: [`request larger than ${LIMITS.maxPayloadBytes} bytes`] };
      v = JSON.parse(v as string);
    }
  } catch {
    return { ok: false, errors: ['request is not valid JSON'] };
  }
  if (v === null || typeof v !== 'object') return { ok: false, errors: ['request must be a JSON object'] };
  const r = SolveInputSchema.safeParse(v);
  if (!r.success) return { ok: false, errors: formatZodError(r.error) };
  return { ok: true, value: r.data as SolveInput };
}
