import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chairInput, sampleVenueInput, syntheticGuests } from './fixtures';
import { solve } from '../shared/solver';

const cloud = vi.hoisted(() => ({ cloudSolveRaw: vi.fn(), setStatus: vi.fn() }));
vi.mock('../src/lib/cloud', () => cloud);
import { runSolve } from '../src/lib/solverClient';
import { handler as solveHandler } from '../amplify/functions/solve-seating/handler';

const ctx = { awsRequestId: 'req-1', getRemainingTimeInMillis: () => 30_000 };
const chairs = chairInput(syntheticGuests(40), {}, { effort: 0.2 });

describe('a cloud failure is never shown as an AWS result', () => {
  beforeEach(() => vi.resetAllMocks());
  it.each([
    ['network error', () => cloud.cloudSolveRaw.mockRejectedValue(new Error('Network error'))],
    ['rejected input', () => cloud.cloudSolveRaw.mockResolvedValue({ ok: false, errors: ['bad'], roundTripMs: 1 })],
    ['malformed response', () => cloud.cloudSolveRaw.mockResolvedValue({ ok: true, result: { hello: 1 }, roundTripMs: 1 })],
  ])('%s: solved in the browser and labelled so', async (_n, fail) => {
    fail();
    const r = await runSolve(chairs, true);
    expect(r.engine).toBe('browser');
    expect(r.note).toMatch(/Cloud solve failed/);
    expect(cloud.setStatus).toHaveBeenCalledWith(expect.objectContaining({ state: 'fallback' }));
    expect(cloud.setStatus).not.toHaveBeenCalledWith(expect.objectContaining({ state: 'cloud-ok' }));
    expect(r.result.status).toBe('FEASIBLE_COMPLETE');
  });
  it('an old backend that ignores the chair layout is refused', async () => {
    const tables = solve(sampleVenueInput({}, { effort: 0.1 }));
    tables.meta.engine = 'aws-lambda';
    cloud.cloudSolveRaw.mockResolvedValue({ ok: true, result: tables, roundTripMs: 5 });
    const r = await runSolve(chairs, true);
    expect(r.engine).toBe('browser');
    expect(r.note).toMatch(/does not support Chair Mode/);
  });
});

describe('solve-seating Lambda handler (run locally)', () => {
  it('refuses callers without an identity', async () => {
    await expect(solveHandler({ arguments: { input: JSON.stringify(chairs) }, identity: null }, ctx)).rejects.toThrow('Unauthorized');
  });
  it('solves a chair layout and logs no names', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const r = JSON.parse(await solveHandler({ arguments: { input: JSON.stringify(chairs) }, identity: { sub: 'u' } }, ctx));
    expect(r.ok).toBe(true);
    expect(r.result.meta.engine).toBe('aws-lambda');
    expect(Object.values(r.result.assignment as Record<string, string>).every((x) => x.startsWith('c:'))).toBe(true);
    const line = log.mock.calls.flat().join('\n');
    log.mockRestore();
    expect(line).toContain('"seatingMode":"chair"');
    expect(line).not.toContain('Guest 1');
  });
});
