/**
 * Conflict cards: deterministic cause + affected people/tables + suggested fixes.
 * A fix is a declarative patch. Nothing is applied without the planner clicking Apply, and every
 * fix is simulated with the real solver + validator before it is offered as "verified".
 * Fixes that change the physical venue (verify access, add a table) say so explicitly.
 */
import type { SolveInput, SolveResult, Table, Violation } from './types';
import { priorityOf } from './types';
import { chairExists, isChairMode, suggestSpaces, withChairLayout } from './chairs';
import { CELL_H, CELL_W, MARGIN_X, STAGE_H } from './venue';

export type FixPatch =
  | { kind: 'verifyAccess'; tables: string[] }
  | { kind: 'addTable'; capacity: number; accessible: boolean; zone: Table['zone'] }
  | { kind: 'addRows'; rows: number } // Chair Mode
  | { kind: 'addSpaces'; count: number } // Chair Mode; new spaces start unverified
  | { kind: 'reopenTable'; table: string }
  | { kind: 'heaterOn'; heater: string }
  | { kind: 'makeSoft'; rules: string[] }
  | { kind: 'removeRules'; rules: string[] };

export interface Fix {
  id: string;
  label: string;
  patch: FixPatch;
  /** Needs someone on site to confirm before applying (venue changes). */
  venueCheck?: string;
}

export interface ConflictCard {
  id: string;
  severity: 'blocker' | 'warning';
  title: string;
  cause: string;
  guests: string[];
  tables: string[];
  fixes: Fix[];
}

export function applyFix(input: SolveInput, p: FixPatch): SolveInput {
  const out: SolveInput = JSON.parse(JSON.stringify(input));
  switch (p.kind) {
    case 'verifyAccess':
      if (isChairMode(out)) {
        const l = out.seating!.chairs!;
        l.verified = [...new Set([...l.verified, ...p.tables.filter((id) => chairExists(l, id)).map((id) => id.slice(2))])].filter((n) => l.accessible.includes(n));
      } else for (const t of out.tables) if (p.tables.includes(t.id)) t.accessVerified = true;
      break;
    case 'addRows': {
      const l = out.seating?.chairs;
      return l ? withChairLayout(out, { ...l, rows: l.rows + p.rows }) : out;
    }
    case 'addSpaces': {
      const l = out.seating?.chairs;
      if (l) l.accessible = [...new Set([...l.accessible, ...suggestSpaces(l, l.accessible.length + p.count)])].slice(0, l.accessible.length + p.count);
      break;
    }
    case 'addTable': {
      const n = out.tables.length + 1;
      let id = `T${n}`;
      let k = n;
      while (out.tables.some((t) => t.id === id)) id = `T${++k}`;
      const maxRow = Math.max(0, ...out.tables.map((t) => t.row));
      const usedCols = new Set(out.tables.filter((t) => t.row === maxRow + 1).map((t) => t.col));
      let col = 0;
      while (usedCols.has(col)) col++;
      out.tables.push({
        id,
        name: `Table ${id.slice(1)}`,
        capacity: p.capacity,
        zone: p.zone,
        nearStage: false,
        accessible: p.accessible,
        accessVerified: false, // a new physical table must be checked on site
        wheelchairSpaces: p.accessible ? 2 : 0,
        active: true,
        covered: true,
        row: maxRow + 1,
        col,
        x: MARGIN_X + col * CELL_W,
        y: STAGE_H + 80 + (maxRow + 1) * CELL_H,
      });
      break;
    }
    case 'reopenTable':
      for (const t of out.tables) if (t.id === p.table) t.active = true;
      break;
    case 'heaterOn':
      if (out.venue) for (const f of out.venue.features) if (f.id === p.heater) f.active = true;
      break;
    case 'makeSoft':
      out.constraints = out.constraints.map((c) => (p.rules.includes(c.id) && c.type !== 'pin' ? { ...c, priority: 'soft' } : c));
      break;
    case 'removeRules':
      out.constraints = out.constraints.filter((c) => !p.rules.includes(c.id));
      break;
  }
  return out;
}

export function buildConflictCards(input: SolveInput, result: SolveResult): ConflictCard[] {
  const cards: ConflictCard[] = [];
  const r = result.report;
  const chair = isChairMode(input) ? input.seating!.chairs! : null;
  const tname = (id: string) => (chair ? id.replace(/^c:/, '') : input.tables.find((t) => t.id === id)?.name ?? id);
  const listed = (ids: string[]) => (ids.length > 8 ? `${ids.slice(0, 8).map(tname).join(', ')} and ${ids.length - 8} more` : ids.map(tname).join(', '));
  const rowFix = (rows: number): Fix => ({ id: 'add', label: `Add ${rows} row${rows === 1 ? '' : 's'} of ${chair!.perRow} chairs`, patch: { kind: 'addRows', rows }, venueCheck: 'Needs the chairs, and space behind the last row.' });
  const unseated = r.unseated.map((u) => u.guestId);
  const add = (c: Omit<ConflictCard, 'id'>) => cards.push({ id: `${c.title}-${cards.length}`, ...c });

  const venueUnverified = r.venue.find((v) => v.code === 'ACCESS_UNVERIFIED');
  const wheelchairUnseated = r.unseated.filter((u) => /wheelchair/.test(u.reason));
  if (wheelchairUnseated.length) {
    const fixes: Fix[] = [];
    if (venueUnverified?.tables?.length)
      fixes.push({
        id: 'verify',
        label: `Mark ${listed(venueUnverified.tables)} as verified accessible`,
        patch: { kind: 'verifyAccess', tables: venueUnverified.tables },
        venueCheck: 'Only apply after someone has walked the route and confirmed a clear wheelchair space at ' + (chair ? 'each of these places.' : 'these tables.'),
      });
    if (chair)
      fixes.push({ id: 'addSpaces', label: `Plan ${wheelchairUnseated.length} more wheelchair space${wheelchairUnseated.length === 1 ? '' : 's'}`, patch: { kind: 'addSpaces', count: wheelchairUnseated.length }, venueCheck: 'New spaces stay unverified, and unused, until someone checks them on site.' });
    else fixes.push({
      id: 'addAccessible',
      label: 'Add an accessible table (10 seat units)',
      patch: { kind: 'addTable', capacity: 10, accessible: true, zone: 'warm' },
      venueCheck: 'Needs a physical table with a step-free route; it stays unverified until you confirm it.',
    });
    add({
      severity: 'blocker',
      title: 'Wheelchair users without accessible seating',
      cause: wheelchairUnseated[0].reason,
      guests: wheelchairUnseated.map((u) => u.guestId),
      tables: venueUnverified?.tables ?? [],
      fixes,
    });
  }

  const capacity = r.unseated.filter((u) => /seat unit\(s\) short|no active tables|chair\(s\) short|no open chairs/.test(u.reason));
  if (capacity.length) {
    const closed = chair ? [] : input.tables.filter((t) => t.active === false);
    add({
      severity: 'blocker',
      title: 'Not enough seats',
      cause: capacity[0].reason,
      guests: capacity.map((u) => u.guestId),
      tables: closed.map((t) => t.id),
      fixes: chair ? [rowFix(Math.max(1, Math.ceil(capacity.length / chair.perRow)))] : [
        ...closed.slice(0, 2).map((t) => ({ id: `reopen-${t.id}`, label: `Reopen ${t.name}`, patch: { kind: 'reopenTable', table: t.id } as FixPatch, venueCheck: 'Only if the table is usable again.' })),
        { id: 'add', label: 'Add a table (10 seats)', patch: { kind: 'addTable', capacity: 10, accessible: false, zone: 'normal' }, venueCheck: 'Needs a physical table and space in the venue.' },
      ],
    });
  }

  const warm = r.unseated.filter((u) => /warm/i.test(u.reason));
  if (warm.length) {
    const hardWarm = input.constraints.filter((c) => c.type === 'warm' && priorityOf(c) === 'hard' && warm.some((u) => u.guestId === c.guest)).map((c) => c.id);
    const offHeaters = input.venue?.features.filter((f) => f.type === 'heater' && !f.active) ?? [];
    add({
      severity: 'blocker',
      title: 'Mandatory warm seating is full',
      cause: warm[0].reason,
      guests: warm.map((u) => u.guestId),
      tables: [],
      fixes: [
        ...offHeaters.slice(0, 2).map((h) => ({ id: `heater-${h.id}`, label: `Turn ${h.label ?? h.id} back on`, patch: { kind: 'heaterOn', heater: h.id } as FixPatch, venueCheck: 'Only if the heater is actually working.' })),
        ...(hardWarm.length ? [{ id: 'soft', label: 'Change these warm requirements to preferences', patch: { kind: 'makeSoft', rules: hardWarm } as FixPatch }] : []),
      ],
    });
  }

  for (const c of r.contradictions) {
    const rules = c.constraintId ? [c.constraintId] : [];
    add({
      severity: 'blocker',
      title: 'Rules that cannot all hold',
      cause: c.message,
      guests: c.guests ?? [],
      tables: c.tables ?? [],
      fixes: rules.length
        ? [
            { id: 'soft', label: 'Make this rule a preference', patch: { kind: 'makeSoft', rules } },
            { id: 'remove', label: 'Remove this rule', patch: { kind: 'removeRules', rules } },
          ]
        : [],
    });
  }

  const other = r.unseated.filter((u) => !u.proven && !warm.includes(u) && !capacity.includes(u) && !wheelchairUnseated.includes(u));
  if (other.length)
    add({
      severity: 'blocker',
      title: 'Guests the search could not place',
      cause: other[0].reason,
      guests: other.map((u) => u.guestId),
      tables: [],
      fixes: chair ? [rowFix(1)] : [{ id: 'add', label: 'Add a table (10 seats)', patch: { kind: 'addTable', capacity: 10, accessible: false, zone: 'normal' }, venueCheck: 'Needs a physical table.' }],
    });

  const draughtyElders = r.metrics.elders.draughty;
  if (draughtyElders > 0) {
    const off = input.venue?.features.filter((f) => f.type === 'heater' && !f.active) ?? [];
    add({
      severity: 'warning',
      title: `${draughtyElders} elder(s) at draughty ${chair ? 'chairs' : 'tables'}`,
      cause: 'Elders prefer warm seats, but warm seats ran out or other rules took priority. This is a preference, not a blocker.',
      guests: [],
      tables: [],
      fixes: off.slice(0, 2).map((h) => ({ id: `heater-${h.id}`, label: `Turn ${h.label ?? h.id} back on`, patch: { kind: 'heaterOn', heater: h.id } as FixPatch, venueCheck: 'Only if the heater works.' })),
    });
  }
  void unseated;
  return cards;
}

export interface FixSimulation {
  before: { seated: number; attending: number; status: string };
  after: { seated: number; attending: number; status: string; valid: boolean };
  verified: boolean; // after-plan passed the independent validator
  result: SolveResult;
  input: SolveInput;
}

/** Run the real solver on the patched input (repairing from the current plan). */
export function simulateFix(input: SolveInput, current: SolveResult, patch: FixPatch, solver: (i: SolveInput) => SolveResult): FixSimulation {
  const next = applyFix(input, patch);
  const result = solver({ ...next, previous: current.assignment, settings: { ...next.settings, mode: 'minDisruption' } });
  return {
    before: { seated: current.report.metrics.assigned, attending: current.report.metrics.attending, status: current.status },
    after: { seated: result.report.metrics.assigned, attending: result.report.metrics.attending, status: result.status, valid: result.report.valid },
    verified: result.report.valid,
    result,
    input: next,
  };
}

export const describeViolation = (v: Violation) => v.message;
