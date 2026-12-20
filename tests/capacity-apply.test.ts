import { describe, expect, it } from 'vitest';
import { addTables, capacityReport, rebuildTables } from '../shared/capacity';
import { solve } from '../shared/solver';
import { tableXY } from '../shared/venue';
import { SolveInputSchema } from '../shared/schema';
import { validateAssignment } from '../shared/validate';
import { sampleVenueInput } from './fixtures';

describe('applying a capacity suggestion (only after the planner asks)', () => {
  const full = sampleVenueInput();
  const short = { ...full, tables: full.tables.slice(0, 40) };

  it('the report itself never changes the venue', () => {
    const before = JSON.stringify(short);
    expect(capacityReport(short).blockers.length).toBeGreaterThan(0);
    expect(JSON.stringify(short)).toBe(before);
  });

  it('adding tables keeps every existing table as it is, adds no overlap and fixes the shortage', () => {
    const next = addTables(short, 5, 10);
    expect(next.tables.slice(0, 40)).toEqual(short.tables);
    expect(new Set(next.tables.map((t) => t.id)).size).toBe(45);
    expect(new Set(next.tables.map((t) => `${tableXY(t).x},${tableXY(t).y}`)).size).toBe(45);
    expect(next.tables.every((t) => tableXY(t).y < next.venue!.height)).toBe(true);
    expect(next.tables.slice(40).some((t) => t.accessible || t.accessVerified)).toBe(false);
    expect(SolveInputSchema.safeParse(next).success).toBe(true);
    const plan = solve(next);
    expect(validateAssignment(next, plan.assignment).status).toBe('FEASIBLE_COMPLETE');
  });

  it('a suggested hall has enough accessible tables, all unverified', () => {
    const r = capacityReport(short).recommended.tables;
    const next = rebuildTables(short, r);
    expect(next.tables.length).toBe(r.count);
    expect(next.tables.filter((t) => t.accessible).length).toBeGreaterThanOrEqual(r.accessible);
    expect(next.tables.some((t) => t.accessVerified)).toBe(false);
  });
});
