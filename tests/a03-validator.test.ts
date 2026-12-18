// A03 — independent feasibility validator + A04 — diagnosis and metrics
import { describe, expect, it } from 'vitest';
import { validateAssignment } from '../shared/validate';
import { solve } from '../shared/solver';
import { generateHall } from '../shared/venue';
import { DEFAULT_SETTINGS, type Guest, type SolveInput, type Table } from '../shared/types';
import { sampleInput } from './fixtures';

const S = { ...DEFAULT_SETTINGS, effort: 1 };
const g = (id: string, extra: Partial<Guest> = {}): Guest => ({ id, name: id.toUpperCase(), family: id, side: 'both', tags: [], rsvp: 'yes', ...extra });
const tiny = (guests: Guest[], tables: Table[], over: Partial<SolveInput> = {}): SolveInput => ({ guests, tables, constraints: [], settings: S, ...over });
const hall = (n: number, cap: number, verified = true) => generateHall(n, cap, 2, { verifiedAccess: verified });

describe('validateAssignment (independent of the optimizer)', () => {
  it('T01: the solver result for the original sample validates independently', () => {
    const input = sampleInput();
    const r = solve(input);
    const v = validateAssignment(input, r.assignment);
    expect(v.valid).toBe(true);
    expect(v.status).toBe('FEASIBLE_COMPLETE');
    expect(v.metrics.assigned).toBe(428);
    expect(v.metrics.attending).toBe(428);
  });

  it('detects guests seated twice / unknown / not attending / missing', () => {
    const input = tiny([g('a'), g('b'), g('c', { rsvp: 'no' })], hall(2, 4));
    const v = validateAssignment(input, { a: 'T1', ghost: 'T1', c: 'T2' });
    const codes = v.hard.map((h) => h.code);
    expect(codes).toContain('UNKNOWN_GUEST');
    expect(codes).toContain('NOT_ATTENDING');
    expect(v.unseated.map((u) => u.guestId)).toEqual(['b']);
    expect(v.status).toBe('INVALID_INPUT');
  });

  it('detects capacity overflow using seat units (wheelchair = 2)', () => {
    const tables = hall(2, 3);
    const input = tiny([g('a', { tags: ['wheelchair'] }), g('b'), g('c')], tables);
    const v = validateAssignment(input, { a: 'T1', b: 'T1', c: 'T2' }); // 2+1 = 3 OK
    expect(v.valid).toBe(true);
    const v2 = validateAssignment({ ...input, guests: [...input.guests, g('d')] }, { a: 'T1', b: 'T1', d: 'T1', c: 'T2' });
    expect(v2.hard.map((h) => h.code)).toContain('OVER_CAPACITY');
  });

  it('wheelchair users need a VERIFIED accessible table with a free wheelchair space', () => {
    const unverified = hall(2, 6, false);
    const input = tiny([g('w', { tags: ['wheelchair'] })], unverified);
    expect(validateAssignment(input, { w: 'T1' }).hard[0].code).toBe('ACCESS');
    const verified = hall(2, 6, true);
    verified[0].wheelchairSpaces = 1;
    const two = tiny([g('w', { tags: ['wheelchair'] }), g('x', { tags: ['wheelchair'] })], verified);
    expect(validateAssignment(two, { w: 'T1', x: 'T1' }).hard.map((h) => h.code)).toContain('WHEELCHAIR_SPACES');
  });

  it('forbidden pair at the same table and broken lock are hard violations', () => {
    const input = tiny([g('a'), g('b')], hall(2, 4), {
      constraints: [
        { id: 'r1', type: 'apart', a: 'a', b: 'b' },
        { id: 'r2', type: 'pin', guest: 'a', table: 'T2' },
      ],
    });
    const codes = validateAssignment(input, { a: 'T1', b: 'T1' }).hard.map((h) => h.code);
    expect(codes).toEqual(expect.arrayContaining(['RULE_APART', 'RULE_PIN']));
  });

  it('mandatory warmth is hard, ordinary warmth wish is soft', () => {
    const tables = hall(2, 4);
    tables[0].zone = 'draughty';
    tables[1].zone = 'warm';
    const hardInput = tiny([g('a')], tables, { constraints: [{ id: 'w', type: 'warm', guest: 'a', priority: 'hard' }] });
    expect(validateAssignment(hardInput, { a: 'T1' }).hard[0].code).toBe('RULE_WARM');
    const softInput = tiny([g('a')], tables, { constraints: [{ id: 'w', type: 'warm', guest: 'a' }] });
    const v = validateAssignment(softInput, { a: 'T1' });
    expect(v.valid).toBe(true);
    expect(v.soft[0].code).toBe('PREF_WARM');
  });

  it('a closed (inactive) table cannot hold guests', () => {
    const tables = hall(2, 4);
    tables[0].active = false;
    expect(validateAssignment(tiny([g('a')], tables), { a: 'T1' }).hard[0].code).toBe('TABLE_INACTIVE');
  });

  it('tampered client result: a forged "valid" plan is rejected', () => {
    const input = sampleInput();
    const r = solve(input);
    const forged = { ...r.assignment };
    const wheel = input.guests.find((x) => x.tags.includes('wheelchair'))!;
    forged[wheel.id] = input.tables.find((t) => !t.accessible)!.id; // move a wheelchair user to an inaccessible table
    const v = validateAssignment(input, forged);
    expect(v.valid).toBe(false);
    expect(v.status).toBe('INVALID_INPUT');
  });
});

describe('solver always returns a validated plan', () => {
  it('no tables → NO_FEASIBLE_PLAN_FOUND with a proven reason', () => {
    const r = solve(tiny([g('a'), g('b')], []));
    expect(r.status).toBe('NO_FEASIBLE_PLAN_FOUND');
    expect(r.report.unseated[0].proven).toBe(true);
    expect(r.report.unseated[0].reason).toMatch(/no active tables/);
  });
  it('lock conflict: guest locked to a closed table is unseated with the exact reason', () => {
    const tables = hall(2, 4);
    tables[1].active = false;
    const r = solve(tiny([g('a'), g('b')], tables, { constraints: [{ id: 'p', type: 'pin', guest: 'a', table: 'T2' }] }));
    expect(r.report.valid).toBe(true);
    expect(r.status).toBe('FEASIBLE_INCOMPLETE');
    expect(r.unseated).toEqual(['a']);
    expect(r.report.contradictions[0].code).toBe('PIN_INACTIVE');
  });
  it('mandatory warm with no warm tables → warm guest unseated (proven), never seated cold', () => {
    const tables = hall(2, 4).map((t) => ({ ...t, zone: 'draughty' as const }));
    const r = solve(tiny([g('a'), g('b')], tables, { constraints: [{ id: 'w', type: 'warm', guest: 'a', priority: 'hard' }] }));
    expect(r.report.valid).toBe(true);
    expect(r.unseated).toEqual(['a']);
    expect(r.report.unseated[0].proven).toBe(true);
  });
  it('forced incomplete result (too few seats) is FEASIBLE_INCOMPLETE and quantified', () => {
    const r = solve(tiny([g('a'), g('b'), g('c')], hall(1, 2)));
    expect(r.status).toBe('FEASIBLE_INCOMPLETE');
    expect(r.unseated.length).toBe(1);
    expect(r.report.unseated[0].reason).toMatch(/1 seat unit\(s\) short/);
  });
});

describe('A04 diagnosis and metrics (audit cases)', () => {
  it('T04: no accessible tables → explicit accessibility cause, not a generic shortage', () => {
    const base = sampleInput();
    const r = solve({ ...base, tables: base.tables.map((t) => ({ ...t, accessible: false })) });
    expect(r.status).toBe('FEASIBLE_INCOMPLETE');
    expect(r.unseated.length).toBe(5);
    for (const u of r.report.unseated) expect(u.reason).toMatch(/wheelchair-accessible/);
    expect(r.report.metrics.wheelchair).toEqual({ total: 5, compliant: 0, unseated: 5 });
  });
  it('unverified accessible tables are reported as a venue verification issue', () => {
    const base = sampleInput();
    const r = solve({ ...base, tables: base.tables.map((t) => ({ ...t, accessVerified: false })) });
    expect(r.report.venue.map((v) => v.code)).toContain('ACCESS_UNVERIFIED');
    expect(r.unseated.length).toBe(5);
  });
  it('T07: all tables cold → elders counted in draughty, zero hard problems, metrics exact', () => {
    const base = sampleInput();
    const r = solve({ ...base, tables: base.tables.map((t) => ({ ...t, zone: 'draughty' as const })) });
    const e = r.report.metrics.elders;
    expect(e.total).toBe(43);
    expect(e.warm + e.normal + e.draughty + e.unseated).toBe(43);
    expect(e.draughty).toBe(43);
    expect(r.report.valid).toBe(true);
  });
  it('T06: insufficient seats are quantified', () => {
    const base = sampleInput();
    const r = solve({ ...base, tables: generateHall(30, 10, 6, { verifiedAccess: true }) });
    expect(r.report.unseated[0].reason).toMatch(/seat unit\(s\) short/);
    expect(r.report.metrics.unseated).toBe(r.unseated.length);
    expect(r.report.metrics.seatUnitsUsed).toBeLessThanOrEqual(300);
  });
  it('family partly unseated is not counted as together; denominators include unseated elders', () => {
    const guests = [g('a', { family: 'F', tags: ['elder'] }), g('b', { family: 'F' }), g('c', { family: 'F' })];
    const input = tiny(guests, hall(1, 2));
    const v = validateAssignment(input, { a: 'T1', b: 'T1' });
    expect(v.metrics.families).toMatchObject({ total: 1, together: 0, split: 1, partlyUnseated: 1 });
    const v2 = validateAssignment(input, { b: 'T1', c: 'T1' });
    expect(v2.metrics.elders).toMatchObject({ total: 1, unseated: 1 });
  });
  it('contradictory rules are reported (together + apart; group bigger than any table)', () => {
    const guests = ['a', 'b', 'c'].map((x) => g(x));
    const input = tiny(guests, hall(2, 2), {
      constraints: [
        { id: '1', type: 'together', a: 'a', b: 'b', priority: 'hard' },
        { id: '2', type: 'together', a: 'b', b: 'c', priority: 'hard' },
        { id: '3', type: 'apart', a: 'a', b: 'c' },
      ],
    });
    const r = solve(input);
    const codes = r.report.contradictions.map((c) => c.code);
    expect(codes).toEqual(expect.arrayContaining(['GROUP_TOO_BIG', 'TOGETHER_APART']));
    expect(r.report.valid).toBe(true);
    expect(r.status).not.toBe('FEASIBLE_COMPLETE');
  });
  it('stability metric distinguishes retained, relocated, newly unseated, arrivals and cancelled', () => {
    const guests = [g('a'), g('b'), g('c', { rsvp: 'no' }), g('d')];
    const input = tiny(guests, hall(2, 2), { previous: { a: 'T1', b: 'T1', c: 'T2', gone: 'T2' } });
    const v = validateAssignment(input, { a: 'T1', d: 'T2' });
    expect(v.metrics.stability).toMatchObject({ previouslySeated: 2, retained: 1, relocated: 0, newlyUnseated: 1, newArrivals: 1, cancelled: 2 });
  });
  it('no applicable wheelchair guests → wheelchair total 0 (UI shows N/A, never 100%)', () => {
    const v = validateAssignment(tiny([g('a')], hall(1, 2)), { a: 'T1' });
    expect(v.metrics.wheelchair.total).toBe(0);
  });
});
