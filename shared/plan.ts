/**
 * Events, immutable plan versions, publication rules and change sets.
 * Used by the browser store AND by the cloud publish handler, so both enforce the same gate.
 */
import type { Guest, PlanStatus, SolveInput, SolveResult, ValidationReport } from './types';
import { inputHash } from './hash';
import { validateAssignment } from './validate';
import { attendingGuests } from './units';

export interface EventDoc {
  id: string;
  title: string;
  venueName: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  timezone: string; // IANA, e.g. Asia/Kolkata
  revision: number; // increments on every edit; used for conflict checks
  input: SolveInput; // guests, tables, venue, rules, settings (no `previous`)
  publishedVersionId?: string;
  synthetic?: boolean; // sample/demo data
}

export type VersionState = 'draft' | 'published' | 'superseded';
export type VersionOrigin = 'solve' | 'repair' | 'manual' | 'rollback';

export interface PlanVersion {
  id: string;
  eventId: string;
  versionNo: number;
  createdAt: string;
  revision: number; // event revision the plan was computed for
  inputHash: string;
  input: SolveInput; // immutable snapshot
  assignment: Record<string, string>;
  status: PlanStatus;
  report: ValidationReport; // computed by the independent validator, never trusted from a client
  engine: 'aws-lambda' | 'browser' | 'manual';
  solverVersion: string;
  computeMs?: number;
  origin: VersionOrigin;
  basedOnVersionId?: string;
  note?: string;
  state: VersionState;
  publishedAt?: string;
}

export class RevisionConflictError extends Error {
  constructor(public expected: number, public actual: number) {
    super(`The event changed (revision ${actual}) since you loaded it (revision ${expected}). Reload and try again.`);
  }
}

export function snapshotInput(input: SolveInput): SolveInput {
  const { previous: _p, ...rest } = input;
  return JSON.parse(JSON.stringify(rest));
}

/** Create an immutable version from any assignment. The report is ALWAYS recomputed here. */
export function makeVersion(args: {
  event: EventDoc;
  assignment: Record<string, string>;
  versionNo: number;
  origin: VersionOrigin;
  engine: PlanVersion['engine'];
  solverVersion: string;
  computeMs?: number;
  basedOnVersionId?: string;
  note?: string;
  id?: string;
  now?: Date;
  previous?: Record<string, string>;
}): PlanVersion {
  const input = snapshotInput(args.event.input);
  const report = validateAssignment(input, args.assignment, { previous: args.previous });
  return {
    id: args.id ?? newId('v'),
    eventId: args.event.id,
    versionNo: args.versionNo,
    createdAt: (args.now ?? new Date()).toISOString(),
    revision: args.event.revision,
    inputHash: inputHash(input),
    input,
    assignment: { ...args.assignment },
    status: report.status,
    report,
    engine: args.engine,
    solverVersion: args.solverVersion,
    computeMs: args.computeMs,
    origin: args.origin,
    basedOnVersionId: args.basedOnVersionId,
    note: args.note,
    state: 'draft',
  };
}

export function versionFromResult(event: EventDoc, result: SolveResult, versionNo: number, origin: VersionOrigin, basedOn?: string, previous?: Record<string, string>): PlanVersion {
  return makeVersion({
    event,
    assignment: result.assignment,
    versionNo,
    origin,
    engine: result.meta.engine,
    solverVersion: result.meta.solverVersion,
    computeMs: result.meta.computeMs,
    basedOnVersionId: basedOn,
    previous,
  });
}

export interface PublishCheck {
  ok: boolean;
  reasons: string[];
  report: ValidationReport;
}

/** Server-side style gate: revalidate the stored assignment; only a complete, current, valid plan publishes. */
export function publishCheck(event: EventDoc, version: PlanVersion): PublishCheck {
  const reasons: string[] = [];
  if (version.eventId !== event.id) reasons.push('This version belongs to a different event.');
  const current = inputHash(snapshotInput(event.input));
  if (version.inputHash !== current || inputHash(version.input) !== version.inputHash)
    reasons.push('The plan is out of date: guests, RSVPs, venue, rules or settings changed after it was computed. Re-run the solver.');
  const report = validateAssignment(event.input, version.assignment);
  if (!report.valid) reasons.push(`Independent validation failed: ${report.hard.slice(0, 3).map((h) => h.message).join(' ')}`);
  else if (report.status !== 'FEASIBLE_COMPLETE')
    reasons.push(`${report.unseated.length} attending guest(s) have no seat. Only complete plans can be published.`);
  if (report.contradictions.length) reasons.push(`${report.contradictions.length} contradictory rule(s) must be resolved first.`);
  return { ok: reasons.length === 0, reasons, report };
}

export interface ChangeSet {
  unchanged: number;
  relocated: Array<{ guestId: string; from: string; to: string }>;
  newlySeated: Array<{ guestId: string; to: string }>; // new arrivals or previously unseated
  cancelled: Array<{ guestId: string; from: string }>;
  newlyUnseated: Array<{ guestId: string; from: string }>;
  affectedTables: string[];
}

export function diffAssignments(before: Record<string, string>, after: Record<string, string>, guests: Guest[], includeMaybe: boolean): ChangeSet {
  const attending = new Set(attendingGuests(guests, includeMaybe).map((g) => g.id));
  const cs: ChangeSet = { unchanged: 0, relocated: [], newlySeated: [], cancelled: [], newlyUnseated: [], affectedTables: [] };
  const tables = new Set<string>();
  for (const [gid, from] of Object.entries(before)) {
    const to = after[gid];
    if (!attending.has(gid)) {
      cs.cancelled.push({ guestId: gid, from });
      tables.add(from);
    } else if (to === undefined) {
      cs.newlyUnseated.push({ guestId: gid, from });
      tables.add(from);
    } else if (to !== from) {
      cs.relocated.push({ guestId: gid, from, to });
      tables.add(from);
      tables.add(to);
    } else cs.unchanged++;
  }
  for (const [gid, to] of Object.entries(after)) {
    if (!(gid in before)) {
      cs.newlySeated.push({ guestId: gid, to });
      tables.add(to);
    }
  }
  cs.affectedTables = [...tables].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return cs;
}

export function newId(prefix: string): string {
  const b = new Uint8Array(9);
  globalThis.crypto.getRandomValues(b);
  return `${prefix}_${Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')}`;
}

/** Apply an edit to an event: bumps the revision (invalidating any computed draft). */
export function editEvent(event: EventDoc, expectedRevision: number, patch: Partial<Omit<EventDoc, 'id' | 'revision'>>): EventDoc {
  if (expectedRevision !== event.revision) throw new RevisionConflictError(expectedRevision, event.revision);
  return { ...event, ...patch, revision: event.revision + 1 };
}

export const isStale = (event: EventDoc, version: PlanVersion | undefined) => !!version && version.inputHash !== inputHash(snapshotInput(event.input));
