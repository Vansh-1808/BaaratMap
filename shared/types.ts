// Shared types used by the React app and the AWS Lambda functions.
// Version 2: adds priorities, pins, venue comfort model, statuses and a categorized report.
// Older saved data (v1) is still accepted: every new field is optional with a documented default.

export type Rsvp = 'yes' | 'no' | 'maybe';
export type Zone = 'warm' | 'normal' | 'draughty';
export type Priority = 'hard' | 'soft';

/** Tags a guest can carry. */
export type GuestTag = 'elder' | 'wheelchair' | 'vip' | 'kid';
export const GUEST_TAGS: GuestTag[] = ['elder', 'wheelchair', 'vip', 'kid'];

export interface Guest {
  id: string;
  name: string;
  family: string; // guests with the same family label prefer to sit together
  side: 'bride' | 'groom' | 'both';
  tags: GuestTag[];
  rsvp: Rsvp;
  /** Seat units this guest occupies. Default: settings.wheelchairSeats for wheelchair users, else 1. */
  seatUnits?: number;
}

export interface Table {
  id: string;
  name: string;
  capacity: number; // seat units
  /** Planner-set zone (v1). With a venue model, the computed comfort zone is used unless zoneOverride is set. */
  zone: Zone;
  nearStage: boolean;
  /** Planner says the table has a wheelchair space + route. Only counts if accessVerified is true. */
  accessible: boolean;
  row: number; // layout position (row 0 = closest to stage)
  col: number;
  /** Floor-plan coordinates (venue units). Generated from row/col if absent. */
  x?: number;
  y?: number;
  /** Number of wheelchair spaces at this table. Default: 2 if accessible, else 0. */
  wheelchairSpaces?: number;
  /** Someone physically checked the accessible route/space. Software cannot verify this. */
  accessVerified?: boolean;
  /** Inactive tables are removed from the plan (e.g. closed because of rain/wind). Default true. */
  active?: boolean;
  /** Under a covered shamiana/indoors. Only matters for open-air venues. Default true. */
  covered?: boolean;
  /** Manual zone override when a venue model is present. */
  zoneOverride?: Zone | null;
}

interface RuleBase {
  id: string;
  /** hard = must hold for a plan to be publishable; soft = preference. Defaults per type (see defaultPriority). */
  priority?: Priority;
  /** Original wish text the rule came from (shown to the planner). */
  note?: string;
}

export type Constraint =
  | (RuleBase & { type: 'apart'; a: string; b: string })
  | (RuleBase & { type: 'together'; a: string; b: string })
  | (RuleBase & { type: 'warm'; guest: string })
  | (RuleBase & { type: 'nearStage'; guest: string })
  | (RuleBase & { type: 'pin'; guest: string; table: string });

export type ConstraintType = Constraint['type'];

export function defaultPriority(type: ConstraintType): Priority {
  return type === 'apart' || type === 'pin' ? 'hard' : 'soft';
}
export const priorityOf = (c: Constraint): Priority => c.priority ?? defaultPriority(c.type);

export interface VenueFeature {
  id: string;
  type: 'heater' | 'entrance';
  x: number;
  y: number;
  /** Influence radius in venue units. */
  radius: number;
  active: boolean;
  label?: string;
}

export interface Venue {
  width: number;
  height: number;
  /** Open-air lawn (uncovered tables lose comfort) vs indoor hall. */
  openAir: boolean;
  stage: { x: number; y: number; w: number; h: number };
  features: VenueFeature[];
}

export type SolveMode = 'fresh' | 'minDisruption' | 'maxComfort';

export interface SolverSettings {
  /** Default seat units for a wheelchair user (guest.seatUnits overrides). */
  wheelchairSeats: number;
  keepFamiliesTogether: boolean;
  /** Seat "maybe" RSVPs too (they reserve a seat). */
  includeMaybe: boolean;
  seed: number;
  /** Annealing effort multiplier. */
  effort: number;
  /** Wall-clock budget for the search in ms (the result is still validated). */
  maxMs: number;
  /** Repair objective when `previous` is given. */
  mode?: SolveMode;
}

/**
 * A block of numbered chairs facing the stage (Chair Mode). Only the layout is stored; the chairs are
 * derived from it (shared/chairs.ts), so 2,000 chairs do not add 2,000 records to the saved event.
 * Chairs are named row letter + number, left to right as seen from the entrance: A1, A2 … B1.
 */
export interface ChairLayout {
  rows: number;
  perRow: number; // chairs per row, across all sections
  aisles: number; // aisles inside the block; there is always a walkway on the left and right edge
  aisleWidth: number; // metres
  stage: 'left' | 'centre' | 'right';
  nearRows: number; // rows from the stage that count as "near the stage"
  /** Keep-apart rules hold when guests are this many rows apart… */
  apartRows: number;
  /** …or this many chair-widths apart sideways. */
  apartChairs: number;
  unavailable: string[]; // chair names that cannot be used
  reserved: string[]; // held by the planner: only a guest locked to the chair may sit there
  accessible: string[]; // wheelchair spaces (a chair beside an aisle or walkway)
  verified: string[]; // subset of `accessible` that someone checked on site
}

export interface Seating {
  mode: 'table' | 'chair';
  chairs?: ChairLayout;
  /** Floor plan of the mode that is not in use, so switching back restores it. Never affects a plan. */
  savedVenue?: Venue;
}

export interface SolveInput {
  guests: Guest[];
  tables: Table[];
  /** Absent = Table Mode, exactly as before. `tables` is kept, but not used, in Chair Mode. */
  seating?: Seating;
  constraints: Constraint[];
  settings: SolverSettings;
  venue?: Venue;
  /** Previous validated plan (guestId -> tableId) used as the repair baseline. */
  previous?: Record<string, string>;
}

export type PlanStatus = 'FEASIBLE_COMPLETE' | 'FEASIBLE_INCOMPLETE' | 'NO_FEASIBLE_PLAN_FOUND' | 'INVALID_INPUT' | 'TIMEOUT';

export interface Violation {
  code: string;
  message: string;
  guests?: string[];
  tables?: string[];
  constraintId?: string;
}

export interface UnseatedGuest {
  guestId: string;
  reason: string;
  /** true only when a deterministic precheck proves no valid seat exists for this guest. */
  proven: boolean;
}

export interface Metrics {
  attending: number;
  assigned: number;
  unseated: number;
  coverage: number; // 0..1
  seatUnitsUsed: number;
  seatUnitsAvailable: number;
  elders: { total: number; warm: number; normal: number; draughty: number; unseated: number };
  warmRequests: { total: number; met: number; unseated: number };
  wheelchair: { total: number; compliant: number; unseated: number };
  families: {
    total: number; // attending families with >= 2 members
    together: number; // all attending members at one table
    split: number;
    intentionallySeparated: number; // split because of a keep-apart rule
    unavoidableSplit: number; // larger than the biggest table
    partlyUnseated: number;
  };
  constraints: { hardTotal: number; hardMet: number; softTotal: number; softMet: number };
  stability?: {
    previouslySeated: number; // previously assigned guests who still attend
    retained: number;
    relocated: number;
    newlyUnseated: number;
    newArrivals: number;
    cancelled: number;
    retentionRate: number | null;
  };
}

export interface ValidationReport {
  /** No hard violations (the assignment itself is safe). */
  valid: boolean;
  status: PlanStatus;
  hard: Violation[];
  unseated: UnseatedGuest[];
  venue: Violation[]; // verification / estimate notices
  soft: Violation[]; // unmet preferences
  warnings: Violation[];
  contradictions: Violation[];
  metrics: Metrics;
}

export interface RunMeta {
  engine: 'aws-lambda' | 'browser';
  solverVersion: string;
  inputHash: string;
  seed: number;
  mode: SolveMode;
  computeMs: number;
  timedOut: boolean;
  iterations: number;
  correlationId?: string;
  roundTripMs?: number;
}

/** Legacy issue format kept for the v1 UI and saved plans. */
export interface Issue {
  severity: 'hard' | 'soft';
  message: string;
}

export interface SolveResult {
  status: PlanStatus;
  assignment: Record<string, string>; // guestId -> tableId
  unseated: string[];
  report: ValidationReport;
  meta: RunMeta;
  score: number;
  moved: string[]; // previously seated guests whose table changed or who became unseated
  // ---- v1 compatibility ----
  issues: Issue[];
  hardViolations: number;
  stats: {
    seatedGuests: number;
    seatsUsed: number;
    seatsAvailable: number;
    familiesTogether: number;
    familiesTotal: number;
    eldersWarm: number;
    eldersTotal: number;
    ms: number;
  };
}

export const SOLVER_VERSION = '2.2.0';

export const DEFAULT_SETTINGS: SolverSettings = {
  wheelchairSeats: 2,
  keepFamiliesTogether: true,
  includeMaybe: true,
  seed: 42,
  effort: 2,
  maxMs: 8000,
  mode: 'fresh',
};

/** Hard limits applied at every API boundary (see docs/BENCHMARKS.md for the measurements behind them). */
export const LIMITS = {
  maxGuests: 2000,
  maxTables: 300,
  maxChairs: 3000,
  maxChairRows: 100,
  maxChairsPerRow: 60,
  maxConstraints: 2000,
  maxNameLength: 120,
  maxEffort: 5,
  maxMs: 20000,
  maxPayloadBytes: 1_500_000,
  maxCsvBytes: 1_000_000,
  maxRuleTextChars: 4000,
};
