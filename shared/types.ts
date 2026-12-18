// Shared types used by the React app and the AWS Lambda functions.

export type Rsvp = 'yes' | 'no' | 'maybe';
export type Zone = 'warm' | 'normal' | 'draughty';

/** Tags a guest can carry. */
export type GuestTag = 'elder' | 'wheelchair' | 'vip' | 'kid';

export interface Guest {
  id: string;
  name: string;
  family: string; // guests with the same family label prefer to sit together
  side: 'bride' | 'groom' | 'both';
  tags: GuestTag[];
  rsvp: Rsvp;
}

export interface Table {
  id: string;
  name: string;
  capacity: number; // seats
  zone: Zone; // warm = inside / near heaters, draughty = near the entrance or open side
  nearStage: boolean;
  accessible: boolean; // has a clear aisle / ramp for wheelchairs
  row: number; // layout position (row 0 = closest to stage)
  col: number;
}

export type Constraint =
  | { id: string; type: 'apart'; a: string; b: string; note?: string }
  | { id: string; type: 'together'; a: string; b: string; note?: string }
  | { id: string; type: 'warm'; guest: string; note?: string }
  | { id: string; type: 'nearStage'; guest: string; note?: string };

export interface SolverSettings {
  /** A wheelchair user takes this many seats' worth of space. */
  wheelchairSeats: number;
  /** Keep family groups at the same table where possible. */
  keepFamiliesTogether: boolean;
  /** Seat "maybe" RSVPs too (they reserve a seat). */
  includeMaybe: boolean;
  /** Random seed so the same input gives the same plan. */
  seed: number;
  /** Annealing effort multiplier (1 = default). */
  effort: number;
}

export interface SolveInput {
  guests: Guest[];
  tables: Table[];
  constraints: Constraint[];
  settings: SolverSettings;
  /** Previous plan (guestId -> tableId). When given, the solver avoids moving people. */
  previous?: Record<string, string>;
}

export interface Issue {
  severity: 'hard' | 'soft';
  message: string;
}

export interface SolveResult {
  assignment: Record<string, string>; // guestId -> tableId
  unseated: string[]; // guest ids that could not be placed anywhere
  issues: Issue[];
  score: number; // lower is better
  hardViolations: number;
  moved: string[]; // guests whose table changed vs `previous`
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

export const DEFAULT_SETTINGS: SolverSettings = {
  wheelchairSeats: 2,
  keepFamiliesTogether: true,
  includeMaybe: true,
  seed: 42,
  effort: 2,
};
