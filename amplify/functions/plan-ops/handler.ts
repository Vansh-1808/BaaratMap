import { makeOps, OpError, type Identity } from '../../../shared/ops';
import { LIMITS } from '../../../shared/types';
import { dynamoRepo } from '../dynamo-repo';
import { log } from '../shared-log';

const ops = makeOps(dynamoRepo);

interface AppSyncEvent {
  arguments: { op: string; payload?: unknown };
  identity?: { sub?: string; username?: string } | null;
  info?: { parentTypeName?: string };
}

const QUERIES = new Set(['listEvents', 'getEvent', 'health']);
const MUTATIONS = new Set(['createEvent', 'saveEvent', 'deleteEvent', 'saveVersion', 'publishVersion', 'rollback', 'createInvitations', 'revokeInvitations']);

export const handler = async (event: AppSyncEvent, context: { awsRequestId: string }) => {
  const t0 = Date.now();
  const correlationId = context.awsRequestId;
  const op = String(event.arguments.op ?? '');
  const isMutation = event.info?.parentTypeName === 'Mutation';
  const identity: Identity | null = event.identity?.sub ? { sub: event.identity.sub, username: event.identity.username } : null;
  let payload: Record<string, unknown> = {};
  try {
    let p = event.arguments.payload ?? {};
    for (let k = 0; k < 2 && typeof p === 'string'; k++) {
      if ((p as string).length > LIMITS.maxPayloadBytes) throw new OpError('TOO_LARGE', 'Request too large.');
      p = JSON.parse(p as string);
    }
    payload = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>;
  } catch (err) {
    return JSON.stringify({ ok: false, code: err instanceof OpError ? err.code : 'INVALID', message: 'Request body is not valid JSON.', correlationId });
  }
  try {
    if (!(isMutation ? MUTATIONS : QUERIES).has(op)) throw new OpError('INVALID', `Unknown operation "${op}".`);
    let data: unknown;
    switch (op) {
      case 'health':
        if (!identity) throw new OpError('UNAUTHENTICATED', 'Sign in first.');
        data = { ok: true, region: process.env.AWS_REGION, time: new Date().toISOString() };
        break;
      case 'listEvents':
        data = (await ops.listEvents(identity)).map((e) => ({ id: e.id, title: e.title, date: e.date, revision: e.revision, publishedVersionId: e.publishedVersionId, updatedAt: e.updatedAt, synthetic: e.synthetic }));
        break;
      case 'getEvent':
        data = await ops.getEvent(identity, String(payload.eventId));
        break;
      case 'createEvent':
        data = await ops.createEvent(identity, payload as never);
        break;
      case 'saveEvent':
        data = await ops.saveEvent(identity, payload as never);
        break;
      case 'deleteEvent':
        await ops.deleteEvent(identity, String(payload.eventId));
        data = { deleted: true };
        break;
      case 'saveVersion':
        data = await ops.saveVersion(identity, payload as never);
        break;
      case 'publishVersion':
        data = await ops.publishVersion(identity, payload as never);
        break;
      case 'rollback':
        data = await ops.rollback(identity, payload as never);
        break;
      case 'createInvitations':
        data = await ops.createInvitations(identity, payload as never);
        break;
      case 'revokeInvitations':
        data = { revoked: await ops.revokeInvitations(identity, payload as never) };
        break;
    }
    log('plan-ops', { correlationId, op, status: 'OK', ms: Date.now() - t0 });
    return JSON.stringify({ ok: true, data, correlationId, serverMs: Date.now() - t0 });
  } catch (err) {
    if (err instanceof OpError) {
      log('plan-ops', { correlationId, op, status: err.code, ms: Date.now() - t0 });
      return JSON.stringify({ ok: false, code: err.code, message: err.message, details: err.details, correlationId });
    }
    log('plan-ops', { correlationId, op, status: 'INTERNAL', error: (err as Error).name, ms: Date.now() - t0 });
    return JSON.stringify({ ok: false, code: 'INTERNAL', message: 'Something went wrong. Try again.', correlationId });
  }
};
