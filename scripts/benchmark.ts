// Deterministic synthetic benchmark. Writes docs/BENCHMARKS.md + docs/evidence/benchmark.json.
// Run: npm run benchmark   (numbers depend on the machine; the environment is recorded in the output)
import { writeFileSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import { solve } from '../shared/solver';
import { validateAssignment } from '../shared/validate';
import { planRepair } from '../shared/repair';
import { applyIncident } from '../shared/incidents';
import { sampleVenueInput, syntheticInput } from '../tests/fixtures';
import type { SolveInput } from '../shared/types';

const SEEDS = [1, 2, 3, 4, 5, 6, 7];
const q = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)];
};
const median = (xs: number[]) => q(xs, 0.5);

interface Row { scenario: string; guests: number; runs: number; medianMs: number; p95Ms: number; maxMs: number; complete: string; valid: string; notes: string }
const rows: Row[] = [];
function bench(name: string, make: (seed: number) => SolveInput, seeds = SEEDS) {
  const ms: number[] = [];
  let complete = 0;
  let valid = 0;
  let timedOut = 0;
  let n = 0;
  let mem = 0;
  for (const seed of seeds) {
    const input = make(seed);
    n = input.guests.filter((g) => g.rsvp !== 'no').length;
    const t0 = performance.now();
    const r = solve(input);
    ms.push(performance.now() - t0);
    mem = Math.max(mem, process.memoryUsage().heapUsed);
    if (r.status === 'FEASIBLE_COMPLETE') complete++;
    if (validateAssignment(input, r.assignment).valid) valid++;
    if (r.meta.timedOut) timedOut++;
  }
  rows.push({ scenario: name, guests: n, runs: seeds.length, medianMs: Math.round(median(ms)), p95Ms: Math.round(q(ms, 0.95)), maxMs: Math.round(Math.max(...ms)), complete: `${complete}/${seeds.length}`, valid: `${valid}/${seeds.length}`, notes: `${timedOut ? `${timedOut} hit time budget; ` : ''}heap ≤ ${Math.round(mem / 1e6)} MB` });
  console.log(rows.at(-1));
}

bench('T02 synthetic small event', (s) => syntheticInput(100, s));
bench('T01 original sample + venue (428 attending)', (s) => sampleVenueInput({}, { seed: s }));
bench('T03 synthetic 1,000 guests', (s) => syntheticInput(1000, s));
bench('T03 synthetic 2,000 guests (API limit)', (s) => syntheticInput(2000, s), [1, 2, 3]);

// ---- repair movement on identical inputs ----
interface Rep { incident: string; minDisruptionMoved: number; maxComfortMoved: number; freshMoved: number; retention: string; status: string; ms: number }
const reps: Rep[] = [];
const base = sampleVenueInput();
const pub = solve(base);
function rep(name: string, next: SolveInput) {
  const t0 = performance.now();
  const plan = planRepair(next, pub.assignment, { compareFresh: true });
  const md = plan.options[0];
  reps.push({
    incident: name,
    minDisruptionMoved: md.changes.relocated.length + md.changes.newlyUnseated.length,
    maxComfortMoved: plan.options[1].changes.relocated.length + plan.options[1].changes.newlyUnseated.length,
    freshMoved: plan.fresh!.moved,
    retention: md.result.report.metrics.stability?.retentionRate != null ? `${(md.result.report.metrics.stability.retentionRate * 100).toFixed(1)}%` : 'N/A',
    status: md.result.status,
    ms: Math.round(performance.now() - t0),
  });
  console.log(reps.at(-1));
}
const wc = base.guests.filter((g) => g.tags.includes('wheelchair')).map((g) => pub.assignment[g.id]);
const accT = base.tables.find((t) => t.accessible && wc.includes(t.id))!.id;
const famOf = (prefix: string) => base.guests.find((g) => g.family.startsWith(prefix))!.family;
rep('T09 occupied accessible table loses access', applyIncident(base, { kind: 'aisleBlocked', tableId: accT }));
rep('T10 family cancels + late family of 5', applyIncident(applyIncident(base, { kind: 'cancelFamily', family: famOf('Hegde') }), { kind: 'lateGuests', family: 'Late family', names: ['L1', 'L2', 'L3', 'L4', 'L5'] }));
rep('T11 late couple (no cancellation)', applyIncident(base, { kind: 'lateGuests', family: 'Late couple', names: ['C1', 'C2'] }));
{
  const n = JSON.parse(JSON.stringify(base)) as SolveInput;
  n.guests.filter((g) => g.rsvp === 'yes').slice(0, 20).forEach((g) => (g.rsvp = 'no'));
  rep('T12 20 cancellations', n);
}
rep('T08 heater H1 fails', applyIncident(base, { kind: 'heaterOff', heaterId: 'H1' }));
rep('T14 heater H3 fails + late family of 3', applyIncident(applyIncident(base, { kind: 'heaterOff', heaterId: 'H3' }), { kind: 'lateGuests', family: 'Late Rao', names: ['R1', 'R2', 'R3'] }));
{
  const n = applyIncident(applyIncident(base, { kind: 'cancelFamily', family: famOf('Jain') }), { kind: 'tableClosed', tableId: pub.assignment[base.guests[40].id] });
  rep('T13 family cancels + an occupied table closes', n);
}

const env = `${os.type()} ${os.release()} · ${os.cpus()[0]?.model ?? 'cpu'} ×${os.cpus().length} · Node ${process.version} · ${new Date().toISOString()}`;
mkdirSync('docs/evidence', { recursive: true });
writeFileSync('docs/evidence/benchmark.json', JSON.stringify({ env, solve: rows, repair: reps }, null, 2));
const md = [
  '# Benchmarks (local, synthetic fixtures)',
  '',
  `Environment: ${env}`,
  '',
  'All fixtures are synthetic. These are measurements from one machine, **not** AWS Lambda timings and not guarantees.',
  'Effort = 2 (default), time budget = 8 s. "Valid" = the independent validator accepted the plan; "complete" = every attending guest seated.',
  '',
  '## Solve time',
  '',
  '| Scenario | Attending | Runs (seeds) | Median ms | p95 ms | Max ms | Complete | Valid | Notes |',
  '|---|---:|---:|---:|---:|---:|---:|---:|---|',
  ...rows.map((r) => `| ${r.scenario} | ${r.guests} | ${r.runs} | ${r.medianMs} | ${r.p95Ms} | ${r.maxMs} | ${r.complete} | ${r.valid} | ${r.notes} |`),
  '',
  'p95 with ≤7 runs is the maximum observation; treat it as indicative.',
  '',
  '## Emergency repair vs fresh re-solve (same input, same baseline plan)',
  '',
  '"Moved" counts previously seated, still-attending guests whose table changed or who lost their seat.',
  '',
  '| Incident | Min-disruption moved | Max-comfort moved | Fresh re-solve moved | Retention (min-disruption) | Status | Time for both options + fresh (ms) |',
  '|---|---:|---:|---:|---:|---|---:|',
  ...reps.map((r) => `| ${r.incident} | ${r.minDisruptionMoved} | ${r.maxComfortMoved} | ${r.freshMoved} | ${r.retention} | ${r.status} | ${r.ms} |`),
  '',
  '## Baseline (v1 solver, measured earlier on a Linux machine)',
  '',
  'From `docs/evidence/baseline-audit.txt` (v1 solver): an occupied accessible table losing access made the v1 repair move **105** guests (fresh solve 409);',
  'with no accessible tables v1 reported a misleading "hall is short on seats".',
  '',
];
writeFileSync('docs/BENCHMARKS.md', md.join('\n'));
console.log('wrote docs/BENCHMARKS.md');
