// A05/A06/B06 — ownership isolation, revision conflicts, server-side publication gate, scoped guest lookup.
// Runs the exact operations core used by the Lambda, against an in-memory repository.
import { describe, expect, it } from 'vitest';
import { makeOps, MemoryRepo, OpError, type Identity } from '../shared/ops';
import { solve } from '../shared/solver';
import { applyIncident } from '../shared/incidents';
import { sampleVenueInput } from './fixtures';

const A: Identity = { sub: 'user-a', username: 'a@example.test' };
const B: Identity = { sub: 'user-b', username: 'b@example.test' };
const input = sampleVenueInput();
const plan = solve(input);

async function setup() {
  const repo = new MemoryRepo();
  const ops = makeOps(repo);
  const e = await ops.createEvent(A, { id: 'event_A1', title: 'Synthetic wedding', input, synthetic: true });
  return { repo, ops, e };
}
const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'OK';
  } catch (err) {
    return (err as OpError).code;
  }
};

describe('T24 isolation between owners', () => {
  it('user B cannot list, read, edit, version, publish, invite or delete user A’s event', async () => {
    const { ops, e } = await setup();
    expect(await ops.listEvents(B)).toEqual([]);
    expect(await code(ops.getEvent(B, e.id))).toBe('NOT_FOUND');
    expect(await code(ops.saveEvent(B, { eventId: e.id, expectedRevision: 1, title: 'hijack' }))).toBe('NOT_FOUND');
    expect(await code(ops.saveVersion(B, { eventId: e.id, expectedRevision: 1, assignment: plan.assignment, origin: 'solve', engine: 'browser' }))).toBe('NOT_FOUND');
    const v = await ops.saveVersion(A, { eventId: e.id, expectedRevision: 1, assignment: plan.assignment, origin: 'solve', engine: 'browser' });
    expect(await code(ops.publishVersion(B, { eventId: e.id, versionId: v.id, expectedRevision: 1 }))).toBe('NOT_FOUND');
    expect(await code(ops.createInvitations(B, { eventId: e.id }))).toBe('NOT_FOUND');
    expect(await code(ops.deleteEvent(B, e.id))).toBe('NOT_FOUND');
    expect((await ops.getEvent(A, e.id)).event.title).toBe('Synthetic wedding');
  });
  it('unauthenticated calls are rejected', async () => {
    const { ops, e } = await setup();
    expect(await code(ops.listEvents(null))).toBe('UNAUTHENTICATED');
    expect(await code(ops.getEvent(null, e.id))).toBe('UNAUTHENTICATED');
  });
  it('owner comes from the identity, never from client data', async () => {
    const { repo, ops } = await setup();
    const e2 = await ops.createEvent(B, { id: 'event_B1', title: 'B', input, ...({ owner: 'user-a::a' } as object) });
    expect((await repo.getEvent(e2.id))!.owner.startsWith('user-b::')).toBe(true);
  });
});

describe('A02 at the API boundary', () => {
  it('invalid payloads are rejected with field errors and never stored', async () => {
    const { ops, repo } = await setup();
    const bad = { ...input, tables: [{ ...input.tables[0], capacity: -5 }] };
    try {
      await ops.createEvent(A, { id: 'event_bad', title: 'x', input: bad });
      throw new Error('should fail');
    } catch (err) {
      expect((err as OpError).code).toBe('INVALID');
      expect((err as OpError).details.join(' ')).toMatch(/capacity cannot be negative/);
    }
    expect(await repo.getEvent('event_bad')).toBeUndefined();
    expect(await code(ops.saveVersion(A, { eventId: 'event_A1', expectedRevision: 1, assignment: ['not', 'an', 'object'], origin: 'solve', engine: 'browser' }))).toBe('INVALID');
  });
});

describe('A05 revisions and publication (server-side)', () => {
  it('stale revision → CONFLICT (concurrent edit)', async () => {
    const { ops, e } = await setup();
    await ops.saveEvent(A, { eventId: e.id, expectedRevision: 1, title: 'Edit 1' });
    expect(await code(ops.saveEvent(A, { eventId: e.id, expectedRevision: 1, title: 'Edit from an old tab' }))).toBe('CONFLICT');
  });
  it('version report is recomputed server-side; forged incomplete plan cannot publish', async () => {
    const { ops, e } = await setup();
    const forged = { ...plan.assignment };
    delete forged[input.guests[0].id];
    const v = await ops.saveVersion(A, { eventId: e.id, expectedRevision: 1, assignment: forged, origin: 'manual', engine: 'manual' });
    expect(v.status).toBe('FEASIBLE_INCOMPLETE');
    try {
      await ops.publishVersion(A, { eventId: e.id, versionId: v.id, expectedRevision: 1 });
      throw new Error('should fail');
    } catch (err) {
      expect((err as OpError).code).toBe('NOT_PUBLISHABLE');
      expect((err as OpError).details.join(' ')).toMatch(/no seat/);
    }
  });
  it('an edit after solving makes the version stale and unpublishable', async () => {
    const { ops, e } = await setup();
    const v = await ops.saveVersion(A, { eventId: e.id, expectedRevision: 1, assignment: plan.assignment, origin: 'solve', engine: 'browser' });
    const e2 = await ops.saveEvent(A, { eventId: e.id, expectedRevision: 1, input: applyIncident(input, { kind: 'heaterOff', heaterId: 'H1' }) });
    try {
      await ops.publishVersion(A, { eventId: e.id, versionId: v.id, expectedRevision: e2.revision });
      throw new Error('should fail');
    } catch (err) {
      expect((err as OpError).details.join(' ')).toMatch(/out of date/);
    }
  });
  it('publish → new version supersedes; rollback creates a new version, history intact', async () => {
    const { ops, e } = await setup();
    const v1 = await ops.saveVersion(A, { eventId: e.id, expectedRevision: 1, assignment: plan.assignment, origin: 'solve', engine: 'browser' });
    const p1 = await ops.publishVersion(A, { eventId: e.id, versionId: v1.id, expectedRevision: 1 });
    expect(p1.event.publishedVersionId).toBe(v1.id);
    const changed = applyIncident(input, { kind: 'lateGuests', family: 'Late', names: ['L One', 'L Two'] });
    const e3 = await ops.saveEvent(A, { eventId: e.id, expectedRevision: p1.event.revision, input: changed });
    const r2 = solve({ ...changed, previous: plan.assignment, settings: { ...changed.settings, mode: 'minDisruption' } });
    const v2 = await ops.saveVersion(A, { eventId: e.id, expectedRevision: e3.revision, assignment: r2.assignment, origin: 'repair', engine: 'browser', basedOnVersionId: v1.id });
    const p2 = await ops.publishVersion(A, { eventId: e.id, versionId: v2.id, expectedRevision: e3.revision });
    const { versions } = await ops.getEvent(A, e.id);
    expect(versions.map((v) => v.state)).toEqual(['superseded', 'published']);
    const rb = await ops.rollback(A, { eventId: e.id, versionId: v1.id, expectedRevision: p2.event.revision });
    expect(rb.version.versionNo).toBe(3);
    expect(rb.version.origin).toBe('rollback');
    expect((await ops.getEvent(A, e.id)).versions.length).toBe(3);
    expect((await ops.getEvent(A, e.id)).event.publishedVersionId).toBe(v2.id); // live version untouched until a new publish
  });
});

describe('T25/T26 guest lookup', () => {
  it('valid token sees their table; wrong/malformed/revoked denied; draft changes do not leak; republish updates', async () => {
    const { ops, e } = await setup();
    expect(await code(ops.createInvitations(A, { eventId: e.id }))).toBe('NOT_PUBLISHABLE');
    const v1 = await ops.saveVersion(A, { eventId: e.id, expectedRevision: 1, assignment: plan.assignment, origin: 'solve', engine: 'browser' });
    const p1 = await ops.publishVersion(A, { eventId: e.id, versionId: v1.id, expectedRevision: 1 });
    const tokens = await ops.createInvitations(A, { eventId: e.id });
    const tok = tokens.find((t) => t.guestIds.length >= 2)!;
    const first = await ops.guestLookup(tok.token);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const gid = tok.guestIds[0];
    expect(first.data.guests[0].tableId).toBe(plan.assignment[gid]);

    expect(await ops.guestLookup('x'.repeat(43))).toEqual({ ok: false, error: 'invalid' });
    expect(await ops.guestLookup('../../etc/passwd')).toEqual({ ok: false, error: 'invalid' });

    // Draft change: move that guest in a new (unpublished) version -> guest still sees published table
    const moved = { ...plan.assignment };
    const otherTable = input.tables.find((t) => t.id !== plan.assignment[gid] && !t.accessible)!.id;
    moved[gid] = otherTable;
    await ops.saveVersion(A, { eventId: e.id, expectedRevision: p1.event.revision, assignment: moved, origin: 'manual', engine: 'manual' });
    const again = await ops.guestLookup(tok.token);
    expect(again.ok && again.data.guests[0].tableId).toBe(plan.assignment[gid]);

    // Publish a new validated version (repair after late guests) -> guest sees the new table if it changed
    // a 6+ person family (not this household) cancels, then this household's table is closed
    const fams = new Map<string, number>();
    for (const g of input.guests) if (g.rsvp !== 'no') fams.set(g.family, (fams.get(g.family) ?? 0) + 1);
    const myFamily = input.guests.find((g) => g.id === gid)!.family;
    const cancel = [...fams.entries()].find(([f, n]) => n >= 6 && n <= 10 && f !== myFamily)![0];
    const changed = applyIncident(applyIncident(input, { kind: 'cancelFamily', family: cancel }), { kind: 'tableClosed', tableId: plan.assignment[gid] });
    const e2 = await ops.saveEvent(A, { eventId: e.id, expectedRevision: p1.event.revision, input: changed });
    const r2 = solve({ ...changed, previous: plan.assignment, settings: { ...changed.settings, mode: 'minDisruption' } });
    const v2 = await ops.saveVersion(A, { eventId: e.id, expectedRevision: e2.revision, assignment: r2.assignment, origin: 'repair', engine: 'browser' });
    await ops.publishVersion(A, { eventId: e.id, versionId: v2.id, expectedRevision: e2.revision });
    const after = await ops.guestLookup(tok.token);
    expect(after.ok && after.data.guests[0].tableId).toBe(r2.assignment[gid]);
    expect(after.ok && after.data.versionNo).toBe(v2.versionNo);

    // Revoke
    await ops.revokeInvitations(A, { eventId: e.id });
    expect(await ops.guestLookup(tok.token)).toEqual({ ok: false, error: 'revoked' });
  });
  it('expired token denied', async () => {
    const repo = new MemoryRepo();
    let now = new Date('2026-12-20T00:00:00Z');
    const ops = makeOps(repo, () => now);
    const e = await ops.createEvent(A, { id: 'event_exp', title: 'x', input });
    const v = await ops.saveVersion(A, { eventId: e.id, expectedRevision: 1, assignment: plan.assignment, origin: 'solve', engine: 'browser' });
    await ops.publishVersion(A, { eventId: e.id, versionId: v.id, expectedRevision: 1 });
    const [t] = await ops.createInvitations(A, { eventId: e.id, days: 1 });
    now = new Date('2026-12-25T00:00:00Z');
    expect(await ops.guestLookup(t.token)).toEqual({ ok: false, error: 'expired' });
  });
  it('stored invitation holds only a hash, never the token', async () => {
    const { ops, e, repo } = await setup();
    const v = await ops.saveVersion(A, { eventId: e.id, expectedRevision: 1, assignment: plan.assignment, origin: 'solve', engine: 'browser' });
    await ops.publishVersion(A, { eventId: e.id, versionId: v.id, expectedRevision: 1 });
    const tokens = await ops.createInvitations(A, { eventId: e.id });
    const dump = JSON.stringify([...repo.invitations.values()]);
    for (const t of tokens.slice(0, 20)) expect(dump).not.toContain(t.token);
  });
});

describe('DynamoDB item size budget', () => {
  it('the 428-guest event and a plan version fit under the 380 KB budget', async () => {
    const { ops, e } = await setup();
    const v = await ops.saveVersion(A, { eventId: e.id, expectedRevision: 1, assignment: plan.assignment, origin: 'solve', engine: 'browser' });
    const size = (o: unknown) => new TextEncoder().encode(JSON.stringify(o)).length;
    expect(size(e)).toBeLessThan(380_000);
    expect(size(v)).toBeLessThan(380_000);
    console.log(`item sizes: event ${size(e)} B, version ${size(v)} B`);
  });
});
