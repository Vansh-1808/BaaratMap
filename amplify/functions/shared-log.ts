/** Structured CloudWatch log line. Only counts, ids, timings and categories — no guest names, rule text or tokens. */
export function log(stage: string, fields: Record<string, string | number | boolean | undefined | null>) {
  console.log(JSON.stringify({ stage, ts: new Date().toISOString(), ...fields }));
}
