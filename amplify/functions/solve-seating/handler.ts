import { solve } from '../../../shared/solver';
import { parseSolveInput } from '../../../shared/schema';
import { LIMITS } from '../../../shared/types';
import { log } from '../shared-log';

interface AppSyncEvent {
  arguments: { input: unknown };
  identity?: { sub?: string } | null;
}

/** Bounded, validated cloud solver. Logs counts and timings only — never names or rule text. */
export const handler = async (event: AppSyncEvent, context: { awsRequestId: string; getRemainingTimeInMillis?: () => number }) => {
  const t0 = Date.now();
  const correlationId = context.awsRequestId;
  if (!event.identity?.sub) throw new Error('Unauthorized');
  const parsed = parseSolveInput(event.arguments.input);
  if (!parsed.ok) {
    log('solve', { correlationId, status: 'INVALID_INPUT', errors: parsed.errors.length });
    return JSON.stringify({ ok: false, status: 'INVALID_INPUT', errors: parsed.errors, correlationId });
  }
  const input = parsed.value;
  // keep the search inside the Lambda timeout with headroom for validation and serialization
  const remaining = context.getRemainingTimeInMillis?.() ?? 30_000;
  const maxMs = Math.max(500, Math.min(input.settings.maxMs, LIMITS.maxMs, remaining - 6000));
  const result = solve({ ...input, settings: { ...input.settings, maxMs } });
  result.meta.engine = 'aws-lambda';
  result.meta.correlationId = correlationId;
  log('solve', {
    correlationId,
    guests: input.guests.length,
    seatingMode: input.seating?.mode ?? 'table',
    tables: input.tables.length,
    chairs: input.seating?.mode === 'chair' ? input.seating.chairs!.rows * input.seating.chairs!.perRow : undefined,
    rules: input.constraints.length,
    mode: result.meta.mode,
    status: result.status,
    hard: result.report.hard.length,
    unseated: result.unseated.length,
    computeMs: result.meta.computeMs,
    totalMs: Date.now() - t0,
    timedOut: result.meta.timedOut,
  });
  return JSON.stringify({ ok: true, result, serverMs: Date.now() - t0, correlationId });
};
