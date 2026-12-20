import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { makeOps, MemoryRepo, OpError, type StoredInvitation } from '../shared/ops';
import { extractStructure } from '../shared/rules';
import { friendlyCloudError } from '../src/lib/cloud';
import { inBatches } from '../amplify/functions/dynamo-repo';
import { solve } from '../shared/solver';
import { chairInput, syntheticGuests } from './fixtures';

const me = { sub: 'me', username: 'me' };
const input = chairInput(syntheticGuests(60), {}, { effort: 0.2 });
const plan = solve(input).assignment;
async function setup(repo = new MemoryRepo(), maxReplyBytes?: number) {
  const ops = makeOps(repo, undefined, { maxReplyBytes });
  const e = await ops.createEvent(me, { id: 'event-1', title: 'Wedding', input });
  const save = (rev: number) => ops.saveVersion(me, { eventId: e.id, expectedRevision: rev, assignment: plan, origin: 'solve', engine: 'browser' });
  return { ops, repo, e, save };
}

describe('long histories stay openable', () => {
  it('trims old versions to the reply limit, always keeps the live and newest ones, and says how many are left out', async () => {
    const one = JSON.stringify(await (await setup()).save(1)).length;
    const { ops, e, save } = await setup(undefined, one * 5);
    const first = await save(1);
    await ops.publishVersion(me, { eventId: e.id, versionId: first.id, expectedRevision: 1 });
    for (let k = 0; k < 9; k++) await save(2);
    const got = await ops.getEvent(me, e.id);
    expect(got.versions.length + got.olderVersions!).toBe(10);
    expect(got.olderVersions).toBeGreaterThan(0);
    expect(got.versions[0]).toMatchObject({ versionNo: 1, state: 'published' });
    expect(got.versions.at(-1)!.versionNo).toBe(10);
    expect(JSON.stringify(got).length).toBeLessThan(one * 5.5);
    expect((await save(2)).versionNo).toBe(11); // numbering still counts the hidden ones
  });
  it('has no limit in the browser', async () => {
    const { ops, e, save } = await setup();
    for (let k = 0; k < 5; k++) await save(1);
    expect(await ops.getEvent(me, e.id)).toMatchObject({ olderVersions: 0, versions: { length: 5 } });
  });
});

describe('publishing is decided by the event record', () => {
  it('a conflict while publishing leaves the live version live', async () => {
    const repo = new MemoryRepo();
    const { ops, e, save } = await setup(repo);
    const a = await save(1);
    await ops.publishVersion(me, { eventId: e.id, versionId: a.id, expectedRevision: 1 });
    const b = await save(2);
    vi.spyOn(repo, 'putEvent').mockRejectedValueOnce(new OpError('CONFLICT', 'changed'));
    await expect(ops.publishVersion(me, { eventId: e.id, versionId: b.id, expectedRevision: 2 })).rejects.toMatchObject({ code: 'CONFLICT' });
    const states = () => ops.getEvent(me, e.id).then((x) => x.versions.map((v) => v.state));
    expect(await states()).toEqual(['published', 'draft']);
    await ops.publishVersion(me, { eventId: e.id, versionId: b.id, expectedRevision: 2 });
    expect(await states()).toEqual(['superseded', 'published']);
  });
});

describe('guest links', () => {
  it('new links are stored before old ones are revoked; expired and revoked links are refused', async () => {
    const repo = new MemoryRepo();
    let now = new Date('2026-12-20T00:00:00Z');
    const ops = makeOps(repo, () => now);
    const e = await ops.createEvent(me, { id: 'event-1', title: 'W', input });
    const v = await ops.saveVersion(me, { eventId: e.id, expectedRevision: 1, assignment: plan, origin: 'solve', engine: 'browser' });
    await ops.publishVersion(me, { eventId: e.id, versionId: v.id, expectedRevision: 1 });
    const old = await ops.createInvitations(me, { eventId: e.id, days: 30 });
    const write = repo.putInvitations.bind(repo);
    const spy = vi.spyOn(repo, 'putInvitations').mockRejectedValueOnce(new Error('database down'));
    await expect(ops.createInvitations(me, { eventId: e.id })).rejects.toThrow('database down');
    expect((await ops.guestLookup(old[0].token)).ok).toBe(true);
    spy.mockImplementation((l: StoredInvitation[]) => write(l));
    const fresh = await ops.createInvitations(me, { eventId: e.id, days: 30 });
    expect(await ops.guestLookup(old[0].token)).toMatchObject({ ok: false, error: 'revoked' });
    expect((await ops.guestLookup(fresh[0].token)).ok).toBe(true);
    now = new Date('2027-02-01T00:00:00Z');
    expect(await ops.guestLookup(fresh[0].token)).toMatchObject({ ok: false, error: 'expired' });
    expect(await ops.revokeInvitations(me, { eventId: e.id })).toBe(fresh.length);
  });
  it('batches writes, never more than 25 at once, and handles every item', async () => {
    let live = 0, peak = 0, done = 0;
    await inBatches(Array.from({ length: 401 }), async () => { peak = Math.max(peak, ++live); await Promise.resolve(); live--; done++; });
    expect([peak, done]).toEqual([25, 401]);
  });
});

describe('requests are checked', () => {
  it('refuses unknown origins, engines and malformed previous plans', async () => {
    const { ops, e } = await setup();
    const args = { eventId: e.id, expectedRevision: 1, assignment: plan, origin: 'solve' as const, engine: 'browser' as const };
    for (const bad of [{ origin: 'x' }, { engine: 'gpu' }, { previous: { a: 1 } }, { previous: null }])
      await expect(ops.saveVersion(me, { ...args, ...bad } as never)).rejects.toMatchObject({ code: 'INVALID' });
  });
});

describe('wording', () => {
  it('cloud problems say what to do', () => {
    expect(friendlyCloudError({ errors: [{ message: 'A network error has occurred.' }] })).toMatchObject({ code: 'NETWORK', message: expect.stringContaining('try again') });
    expect(friendlyCloudError(Object.assign(new Error('No current user'), { name: 'NoSignedUser' })).message).toContain('Sign in again');
    expect(friendlyCloudError({ errors: [{ message: 'Execution timed out.' }] }).code).toBe('TIMEOUT');
  });
  it.each(['Ramesh uncle and Suresh uncle in different rows', 'Ramesh uncle aur Suresh uncle ko alag rows mein bithana'])('chair wish: %s', (s) => {
    expect(extractStructure(s)?.type).toBe('apart');
    expect(extractStructure(s)?.people).toHaveLength(2);
  });
  it('keeps weddings saved under the first name', () => {
    expect(readFileSync('src/lib/localRepo.ts', 'utf8')).toContain("'shaadi-seating-solver:v2'");
  });
});
