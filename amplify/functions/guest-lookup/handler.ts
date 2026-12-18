import { makeOps } from '../../../shared/ops';
import { dynamoRepo } from '../dynamo-repo';
import { log } from '../shared-log';

const ops = makeOps(dynamoRepo);

// Best-effort per-container throttle by source IP (tokens are 256-bit, so guessing is not feasible anyway).
const hits = new Map<string, { n: number; t: number }>();
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 30;

export const handler = async (event: { arguments: { token: string }; request?: { headers?: Record<string, string> } }, context: { awsRequestId: string }) => {
  const t0 = Date.now();
  const ip = (event.request?.headers?.['x-forwarded-for'] ?? 'unknown').split(',')[0].trim();
  const h = hits.get(ip);
  if (h && t0 - h.t < WINDOW_MS) {
    if (++h.n > MAX_PER_WINDOW) {
      log('guest-lookup', { correlationId: context.awsRequestId, status: 'RATE_LIMITED' });
      return JSON.stringify({ ok: false, error: 'rate_limited' });
    }
  } else hits.set(ip, { n: 1, t: t0 });
  if (hits.size > 10_000) hits.clear();
  const r = await ops.guestLookup(String(event.arguments.token ?? ''));
  // never log the token
  log('guest-lookup', { correlationId: context.awsRequestId, status: r.ok ? 'OK' : r.error, ms: Date.now() - t0 });
  return JSON.stringify(r);
};
