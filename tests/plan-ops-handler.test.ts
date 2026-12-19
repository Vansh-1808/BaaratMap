// Tests the actual plan-ops AppSync Lambda handler with the exact event shape produced by
// Amplify Gen 2 @function VTL resolvers (`typeName` + `fieldName`, no `info`), plus security gates.
import { describe, expect, it, vi } from 'vitest';
import { makeOps, MemoryRepo, type StoredEvent, type StoredInvitation, type StoredVersion } from '../shared/ops';
import { solve } from '../shared/solver';
import { LIMITS } from '../shared/types';
import { makePlanOpsHandler, type AppSyncEvent } from '../amplify/functions/plan-ops/handler';
import { sampleVenueInput } from './fixtures';

const A = { sub: 'cognito-sub-a', username: 'planner-a@example.test' };
const B = { sub: 'cognito-sub-b', username: 'planner-b@example.test' };
const ctx = { awsRequestId: 'req-test-123' };

interface Envelope<T = unknown> {
  ok: boolean;
  data?: T;
  code?: string;
  message?: string;
  details?: string[];
  correlationId?: string;
  serverMs?: number;
}

const parseEnv = <T = unknown>(raw: string): Envelope<T> => JSON.parse(raw) as Envelope<T>;

/** Exact AppSync payload shape synthesized by Amplify Gen 2 FunctionTransformer VTL. */
const appsyncVtlEvent = (
  typeName: 'Query' | 'Mutation',
  op: string,
  payload: unknown,
  identity: AppSyncEvent['identity'] = A,
  stringifyPayload = true,
): AppSyncEvent => ({
  typeName,
  fieldName: typeName === 'Mutation' ? 'plannerMutation' : 'plannerQuery',
  arguments: {
    op,
    payload: stringifyPayload ? JSON.stringify(payload) : payload,
  },
  identity,
});

describe('plan-ops AppSync handler', () => {
  it('creates a sample wedding, persists events/versions/invites, and handles the full authenticated workflow', async () => {
    const repo = new MemoryRepo();
    const handler = makePlanOpsHandler(repo);
    const ops = makeOps(repo);
    const input = sampleVenueInput();
    const eventArgs = {
      id: 'sample_m123456',
      title: 'Sample winter wedding (fictional)',
      venueName: 'Sample Lawns (fictional venue)',
      date: '2026-12-27',
      time: '19:00',
      timezone: 'Asia/Kolkata',
      input,
      synthetic: true,
    };

    // 1. Create sample wedding via Mutation.plannerMutation (VTL payload: typeName/fieldName, no info)
    const created = parseEnv<StoredEvent>(await handler(appsyncVtlEvent('Mutation', 'createEvent', eventArgs), ctx));
    expect(created.ok).toBe(true);
    expect(created.data?.id).toBe(eventArgs.id);
    expect(created.data?.revision).toBe(1);
    expect(created.data?.synthetic).toBe(true);
    expect(created.data?.owner).toBe(`${A.sub}::${A.username}`);

    // 2. List & load persisted event via Query.plannerQuery
    const listed = parseEnv<Array<Pick<StoredEvent, 'id' | 'title' | 'revision'>>>(
      await handler(appsyncVtlEvent('Query', 'listEvents', {}), ctx),
    );
    expect(listed.ok).toBe(true);
    expect(listed.data?.map((e) => e.id)).toEqual([eventArgs.id]);

    const loaded = parseEnv<{ event: StoredEvent; versions: StoredVersion[] }>(
      await handler(appsyncVtlEvent('Query', 'getEvent', { eventId: eventArgs.id }), ctx),
    );
    expect(loaded.ok).toBe(true);
    expect(loaded.data?.event.input.guests.length).toBe(434);
    expect(loaded.data?.versions).toEqual([]);

    // 3. Save edits, save solved version, publish, create guest invitations, rollback, revoke, delete
    const updatedInput = { ...input, guests: input.guests.map((g, idx) => (idx === 0 ? { ...g, rsvp: 'no' as const } : g)) };
    const savedEv = parseEnv<StoredEvent>(
      await handler(appsyncVtlEvent('Mutation', 'saveEvent', { eventId: eventArgs.id, expectedRevision: 1, input: updatedInput }, A, false), ctx),
    );
    expect(savedEv.ok).toBe(true);
    expect(savedEv.data?.revision).toBe(2);

    const solved = solve(updatedInput);
    const savedVer = parseEnv<StoredVersion>(
      await handler(
        appsyncVtlEvent('Mutation', 'saveVersion', {
          eventId: eventArgs.id,
          expectedRevision: 2,
          assignment: solved.assignment,
          origin: 'solve',
          engine: 'aws-lambda',
          computeMs: solved.meta.computeMs,
        }),
        ctx,
      ),
    );
    expect(savedVer.ok).toBe(true);
    expect(savedVer.data?.status).toBe('FEASIBLE_COMPLETE');

    const published = parseEnv<{ event: StoredEvent; version: StoredVersion }>(
      await handler(
        appsyncVtlEvent('Mutation', 'publishVersion', {
          eventId: eventArgs.id,
          versionId: savedVer.data!.id,
          expectedRevision: 2,
        }),
        ctx,
      ),
    );
    expect(published.ok).toBe(true);
    expect(published.data?.event.publishedVersionId).toBe(savedVer.data!.id);
    expect(published.data?.version.state).toBe('published');

    const invites = parseEnv<Array<{ token: string; householdLabel: string; guestIds: string[] }>>(
      await handler(appsyncVtlEvent('Mutation', 'createInvitations', { eventId: eventArgs.id, days: 30 }), ctx),
    );
    expect(invites.ok).toBe(true);
    expect(invites.data!.length).toBeGreaterThan(0);

    const guestView = await ops.guestLookup(invites.data![0].token);
    expect(guestView.ok).toBe(true);

    const rolled = parseEnv<{ event: StoredEvent; version: StoredVersion }>(
      await handler(
        appsyncVtlEvent('Mutation', 'rollback', {
          eventId: eventArgs.id,
          versionId: savedVer.data!.id,
          expectedRevision: published.data!.event.revision,
        }),
        ctx,
      ),
    );
    expect(rolled.ok).toBe(true);
    expect(rolled.data?.version.origin).toBe('rollback');

    const revoked = parseEnv<{ revoked: number }>(
      await handler(appsyncVtlEvent('Mutation', 'revokeInvitations', { eventId: eventArgs.id }), ctx),
    );
    expect(revoked.ok).toBe(true);
    expect(revoked.data?.revoked).toBe(invites.data!.length);

    const deleted = parseEnv<{ deleted: boolean }>(
      await handler(appsyncVtlEvent('Mutation', 'deleteEvent', { eventId: eventArgs.id }), ctx),
    );
    expect(deleted.ok).toBe(true);
    expect(deleted.data?.deleted).toBe(true);

    const afterDelete = parseEnv<Array<unknown>>(await handler(appsyncVtlEvent('Query', 'listEvents', {}), ctx));
    expect(afterDelete.ok).toBe(true);
    expect(afterDelete.data).toEqual([]);
  });

  it('supports direct AppSync Lambda resolver info.parentTypeName as well as Amplify VTL typeName', async () => {
    const handler = makePlanOpsHandler(new MemoryRepo());
    const input = sampleVenueInput();
    const res = parseEnv<StoredEvent>(
      await handler(
        {
          info: { parentTypeName: 'Mutation', fieldName: 'plannerMutation' },
          arguments: { op: 'createEvent', payload: JSON.stringify({ id: 'direct_01', title: 'Direct', input }) },
          identity: A,
        },
        ctx,
      ),
    );
    expect(res.ok).toBe(true);

    const health = parseEnv<{ ok: boolean }>(
      await handler(
        {
          info: { parentTypeName: 'Query' },
          arguments: { op: 'health', payload: '{}' },
          identity: A,
        },
        ctx,
      ),
    );
    expect(health.ok).toBe(true);
  });

  it('preserves security controls: separates Query vs Mutation ops, blocks unauthenticated and cross-owner access', async () => {
    const repo = new MemoryRepo();
    const handler = makePlanOpsHandler(repo);
    const input = sampleVenueInput();

    // Mutation ops cannot be invoked over Query
    for (const op of ['createEvent', 'saveEvent', 'deleteEvent', 'saveVersion', 'publishVersion', 'rollback', 'createInvitations', 'revokeInvitations']) {
      const res = parseEnv(await handler(appsyncVtlEvent('Query', op, {}), ctx));
      expect(res.ok).toBe(false);
      expect(res.code).toBe('INVALID');
      expect(res.message).toBe(`Unknown operation "${op}".`);
    }

    // Query ops cannot be invoked over Mutation
    for (const op of ['listEvents', 'getEvent', 'health']) {
      const res = parseEnv(await handler(appsyncVtlEvent('Mutation', op, {}), ctx));
      expect(res.ok).toBe(false);
      expect(res.code).toBe('INVALID');
      expect(res.message).toBe(`Unknown operation "${op}".`);
    }

    // Mismatched typeName='Query' with fieldName='plannerMutation' fails closed
    const mismatch = parseEnv(
      await handler(
        {
          typeName: 'Query',
          fieldName: 'plannerMutation',
          arguments: { op: 'createEvent', payload: { id: 'evt_fail', title: 'x', input } },
          identity: A,
        },
        ctx,
      ),
    );
    expect(mismatch.ok).toBe(false);
    expect(mismatch.code).toBe('INVALID');

    // Unauthenticated rejected
    const unauth = parseEnv(await handler(appsyncVtlEvent('Mutation', 'createEvent', { id: 'evt_unauth', title: 'x', input }, null), ctx));
    expect(unauth.ok).toBe(false);
    expect(unauth.code).toBe('UNAUTHENTICATED');

    // Owner isolation
    const createA = parseEnv(await handler(appsyncVtlEvent('Mutation', 'createEvent', { id: 'evt_owner_a', title: 'A', input }, A), ctx));
    expect(createA.ok).toBe(true);
    const listB = parseEnv<unknown[]>(await handler(appsyncVtlEvent('Query', 'listEvents', {}, B), ctx));
    expect(listB.ok).toBe(true);
    expect(listB.data).toEqual([]);
    const getB = parseEnv(await handler(appsyncVtlEvent('Query', 'getEvent', { eventId: 'evt_owner_a' }, B), ctx));
    expect(getB.ok).toBe(false);
    expect(getB.code).toBe('NOT_FOUND');
    const delB = parseEnv(await handler(appsyncVtlEvent('Mutation', 'deleteEvent', { eventId: 'evt_owner_a' }, B), ctx));
    expect(delB.ok).toBe(false);
    expect(delB.code).toBe('NOT_FOUND');
  });

  it('rejects malformed JSON and oversized payloads cleanly', async () => {
    const handler = makePlanOpsHandler(new MemoryRepo());
    const badJson = parseEnv(await handler({ typeName: 'Mutation', fieldName: 'plannerMutation', arguments: { op: 'createEvent', payload: '{"broken":' }, identity: A }, ctx));
    expect(badJson.ok).toBe(false);
    expect(badJson.code).toBe('INVALID');

    const tooBig = parseEnv(
      await handler(
        { typeName: 'Mutation', fieldName: 'plannerMutation', arguments: { op: 'createEvent', payload: 'x'.repeat(LIMITS.maxPayloadBytes + 1) }, identity: A },
        ctx,
      ),
    );
    expect(tooBig.ok).toBe(false);
    expect(tooBig.code).toBe('TOO_LARGE');
    expect(tooBig.message).toBe('Request too large.');
  });

  it('exported Lambda handler routes createEvent through plannerMutation and calls repo', async () => {
    const mem = new MemoryRepo();
    vi.resetModules();
    vi.doMock('../amplify/functions/dynamo-repo', () => ({
      dynamoRepo: mem,
    }));
    const mod = await import('../amplify/functions/plan-ops/handler');
    const input = sampleVenueInput();
    const res = parseEnv<StoredEvent>(
      await mod.handler(
        appsyncVtlEvent('Mutation', 'createEvent', { id: 'sample_lambda1', title: 'Sample Lambda', input, synthetic: true }),
        ctx,
      ),
    );
    expect(res.ok).toBe(true);
    expect(res.data?.id).toBe('sample_lambda1');
    expect((await mem.getEvent('sample_lambda1'))?.owner).toBe(`${A.sub}::${A.username}`);
    vi.doUnmock('../amplify/functions/dynamo-repo');
    vi.resetModules();
  });
});

describe('cloudBackend client operation routing', () => {
  it('routes createEvent and all cloud mutations/queries through typed plannerMutation / plannerQuery', async () => {
    const calls: Array<{ kind: 'query' | 'mutation'; name: string; args: unknown; authMode?: string }> = [];
    const repo = new MemoryRepo();
    const handler = makePlanOpsHandler(repo);

    vi.resetModules();
    vi.doMock('../src/lib/cloud', async () => {
      const actual = await vi.importActual<typeof import('../src/lib/cloud')>('../src/lib/cloud');
      const runOp = async (kind: 'query' | 'mutation', args: { op: string; payload: string }) => {
        calls.push({ kind, name: kind === 'mutation' ? 'plannerMutation' : 'plannerQuery', args, authMode: 'userPool' });
        const raw = await handler(
          {
            typeName: kind === 'mutation' ? 'Mutation' : 'Query',
            fieldName: kind === 'mutation' ? 'plannerMutation' : 'plannerQuery',
            arguments: args,
            identity: A,
          },
          ctx,
        );
        const env = actual.parseJson<Envelope>(raw);
        if (!env.ok) throw new actual.CloudError(env.code ?? 'ERROR', env.message ?? 'Failed', env.details, env.correlationId);
        return env.data;
      };
      return {
        ...actual,
        plannerCall: <T,>(op: string, payload: unknown, mutation: boolean) =>
          runOp(mutation ? 'mutation' : 'query', { op, payload: JSON.stringify(payload ?? {}) }) as Promise<T>,
        cloudGuestLookup: async (token: string) => {
          calls.push({ kind: 'query', name: 'guestLookup', args: { token }, authMode: 'apiKey' });
          return makeOps(repo).guestLookup(token);
        },
      };
    });

    const { cloudBackend } = await import('../src/lib/backend');
    const input = sampleVenueInput();
    const created = await cloudBackend.createEvent({ id: 'sample_client1', title: 'Sample wedding', input, synthetic: true });
    expect(created.id).toBe('sample_client1');
    expect(calls[0]).toEqual({
      kind: 'mutation',
      name: 'plannerMutation',
      args: { op: 'createEvent', payload: expect.any(String) },
      authMode: 'userPool',
    });

    const list = await cloudBackend.listEvents();
    expect(list.map((e) => e.id)).toEqual(['sample_client1']);
    expect(calls[1].name).toBe('plannerQuery');

    const loaded = await cloudBackend.getEvent('sample_client1');
    expect(loaded.event.title).toBe('Sample wedding');
    expect(calls[2].name).toBe('plannerQuery');

    vi.doUnmock('../src/lib/cloud');
    vi.resetModules();
  });
});

// Sanity helper unused warnings avoided: keep Invitation type imported cleanly
type _EnsureTypes = StoredInvitation;
