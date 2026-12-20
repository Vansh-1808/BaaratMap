// Deterministic synthetic benchmark. Writes docs/BENCHMARKS.md + docs/evidence/benchmark.json.
// Run: npm run benchmark   (numbers depend on the machine; the environment is recorded in the output)
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { solve } from '../shared/solver';
import { validateAssignment } from '../shared/validate';
import { planRepair } from '../shared/repair';
import { applyIncident } from '../shared/incidents';
import { versionFromResult, type EventDoc } from '../shared/plan';
import { walkways } from '../shared/chairs';
import { chairInput, sampleGuests, sampleVenueInput, syntheticGuests, syntheticInput } from '../tests/fixtures';
import type { SolveInput } from '../shared/types';

const SEEDS = [1, 2, 3, 4, 5, 6, 7];
const q = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)];
};
const median = (xs: number[]) => q(xs, 0.5);

interface Row { mode: 'Table' | 'Chair'; scenario: string; guests: number; seats: number; runs: number; medianMs: number; maxMs: number; seated: string; complete: string; hard: number; wheelchair: string; families: string; heapMb: number; eventKb: number; planKb: number; timedOut: number }
const rows: Row[] = [];
const kb = (o: unknown) => Math.round(new TextEncoder().encode(JSON.stringify(o)).length / 1000);
function bench(mode: Row['mode'], scenario: string, make: (seed: number) => SolveInput, seeds = SEEDS) {
  const ms: number[] = [];
  const t = { complete: 0, timedOut: 0, hard: 0, seated: 0, attending: 0, wheel: 0, wheelAll: 0, fam: 0, famAll: 0, heap: 0 };
  let last: { input: SolveInput; plan: ReturnType<typeof solve> } | undefined;
  for (const seed of seeds) {
    const input = make(seed);
    const t0 = performance.now();
    const plan = solve(input);
    ms.push(performance.now() - t0);
    t.heap = Math.max(t.heap, process.memoryUsage().heapUsed);
    const v = validateAssignment(input, plan.assignment); // independent check, not the solver's own report
    const m = v.metrics;
    if (v.status === 'FEASIBLE_COMPLETE') t.complete++;
    if (plan.meta.timedOut) t.timedOut++;
    t.hard += v.hard.length;
    t.seated += m.assigned;
    t.attending += m.attending;
    t.wheel += m.wheelchair.compliant;
    t.wheelAll += m.wheelchair.total;
    t.fam += m.families.together;
    t.famAll += m.families.total;
    last = { input, plan };
  }
  const { input, plan } = last!;
  const event: EventDoc = { id: 'e', title: 'Benchmark', venueName: '', date: '', time: '', timezone: 'Asia/Kolkata', revision: 1, input };
  rows.push({
    mode, scenario, guests: plan.report.metrics.attending, seats: plan.report.metrics.seatUnitsAvailable, runs: seeds.length,
    medianMs: Math.round(median(ms)), maxMs: Math.round(Math.max(...ms)),
    seated: `${((t.seated / t.attending) * 100).toFixed(1)}%`, complete: `${t.complete}/${seeds.length}`, hard: t.hard,
    wheelchair: `${t.wheel}/${t.wheelAll}`, families: `${t.fam}/${t.famAll} (${((t.fam / t.famAll) * 100).toFixed(0)}%)`,
    heapMb: Math.round(t.heap / 1e6), eventKb: kb(event), planKb: kb(versionFromResult(event, plan, 1, 'solve')), timedOut: t.timedOut,
  });
  console.log(rows.at(-1));
}

bench('Table', 'T01 sample wedding', (s) => sampleVenueInput({}, { seed: s }));
bench('Chair', 'T01 sample wedding', (s) => chairInput(sampleGuests(), {}, { seed: s }));
for (const n of [100, 500, 1000, 1200, 2000]) {
  const seeds = n >= 2000 ? [1, 2, 3] : [1, 2, 3, 4, 5];
  bench('Table', `${n.toLocaleString('en')} synthetic guests`, (s) => syntheticInput(n, s), seeds);
  bench('Chair', `${n.toLocaleString('en')} synthetic guests`, (s) => chairInput(syntheticGuests(n, s), {}, { seed: s }), seeds);
}
// cases that must NOT look like a success
const unverified = (i: SolveInput): SolveInput => (i.seating ? { ...i, seating: { ...i.seating, chairs: { ...i.seating.chairs!, verified: [] } } } : { ...i, tables: i.tables.map((t) => ({ ...t, accessVerified: false })) });
bench('Table', 'Expected to be incomplete: no space verified', (s) => unverified(sampleVenueInput({}, { seed: s })), [1]);
bench('Chair', 'Expected to be incomplete: no space verified', (s) => unverified(chairInput(sampleGuests(), {}, { seed: s })), [1]);
bench('Table', 'Expected to be incomplete: 4 tables too few', (s) => { const i = sampleVenueInput({}, { seed: s }); return { ...i, tables: i.tables.slice(0, 40) }; }, [1]);
bench('Chair', 'Expected to be incomplete: 40 chairs too few', (s) => chairInput(sampleGuests(), { rows: 16 }, { seed: s }), [1]);

// ---- repair movement on identical inputs ----
interface Rep { mode: 'Table' | 'Chair'; incident: string; minDisruptionMoved: number; maxComfortMoved: number; freshMoved: number; retention: string; status: string; ms: number }
const reps: Rep[] = [];
const base = sampleVenueInput();
const pub = solve(base);
function rep(name: string, next: SolveInput, mode: Rep['mode'] = 'Table', from = pub.assignment) {
  const t0 = performance.now();
  const plan = planRepair(next, from, { compareFresh: true });
  const md = plan.options[0];
  reps.push({
    mode,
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

{
  const c = chairInput(sampleGuests());
  const from = solve(c).assignment;
  const go = (name: string, next: SolveInput) => rep(name, next, 'Chair', from);
  const used = new Set(c.guests.filter((g) => g.tags.includes('wheelchair')).map((g) => from[g.id]?.slice(2)));
  const left = walkways(c.seating!.chairs!)[0];
  go(`Left walkway blocked (${left.spaces.filter((s) => used.has(s)).length} wheelchair users on it)`, applyIncident(c, { kind: 'walkwayBlocked', walkway: 0 }));
  go('Centre aisle blocked', applyIncident(c, { kind: 'walkwayBlocked', walkway: 1 }));
  go('Late couple', applyIncident(c, { kind: 'lateGuests', family: 'Late couple', names: ['C1', 'C2'] }));
  go('Family cancels + late family of 5', applyIncident(applyIncident(c, { kind: 'cancelFamily', family: famOf('Hegde') }), { kind: 'lateGuests', family: 'Late family', names: ['L1', 'L2', 'L3', 'L4', 'L5'] }));
  go('Heater H1 fails', applyIncident(c, { kind: 'heaterOff', heaterId: 'H1' }));
  go('Row E (24 chairs) closed', applyIncident(c, { kind: 'rowClosed', row: 4 }));
}

/** Chrome timings come from `npm run benchmark:browser`, which writes its own evidence file. */
function chromeTable(): string[] {
  const file = 'docs/evidence/browser-benchmark.json';
  if (!existsSync(file)) return [];
  const d = JSON.parse(readFileSync(file, 'utf8')) as { browser: string; results: Record<string, string | number>[] };
  return [
    '## In Chrome (one run each, includes test-tool overhead)',
    '',
    `Measured with \`npm run benchmark:browser\` in ${d.browser}. These use a simpler imported guest list than the table above, so the solver times differ.`,
    '',
    '| Mode | Guests | Import CSV ms | Find guest in list ms | Solver ms | Generate to result ms | Draw map ms | Find guest on map ms | Seated |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|',
    ...d.results.map((r) => `| ${r.mode === 'chair' ? 'Chair' : 'Table'} | ${r.guests} | ${r.importMs} | ${r.searchMs} | ${r.solverMs} | ${r.solveAndShowMs} | ${r.mapDrawMs} | ${r.findGuestMs} | ${r.seated} |`),
    '',
  ];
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
  'Effort = 2 (default), time budget = 8 s. "Complete" = every attending guest is seated and the independent validator accepted the plan.',
  '',
  '## Table Mode and Chair Mode',
  '',
  'Same guest lists in both modes. Each plan is checked by the independent validator; "hard violations" is the total over all runs.',
  'Families count as together in Table Mode when they share one table, and in Chair Mode when they sit in touching chairs (side by side or directly behind). These are different tests, so do not compare the two percentages directly.',
  '',
  '| Mode | Scenario | Attending | Seats | Runs | Median ms | Max ms | Seated | Complete | Hard violations | Wheelchair users in verified spaces | Families together |',
  '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
  ...rows.map((r) => `| ${r.mode} | ${r.scenario} | ${r.guests} | ${r.seats} | ${r.runs} | ${r.medianMs} | ${r.maxMs} | ${r.seated} | ${r.complete} | ${r.hard} | ${r.wheelchair} | ${r.families} |`),
  '',
  `Runs that hit the 8 s limit: ${rows.reduce((s, r) => s + r.timedOut, 0)}. The "expected to be incomplete" rows show that the solver leaves guests unseated, and says why, when no safe seat exists.`,
  '',
  '## Memory and record size',
  '',
  'DynamoDB allows 400 KB per item; the app refuses to save above 380 KB.',
  '',
  '| Mode | Scenario | Heap MB | Event record KB | Plan version record KB |',
  '|---|---|---:|---:|---:|',
  ...rows.filter((r) => !r.scenario.startsWith('Expected')).map((r) => `| ${r.mode} | ${r.scenario} | ${r.heapMb} | ${r.eventKb} | ${r.planKb} |`),
  '',
  '## Browser and AWS Lambda',
  '',
  'The times above are Node on one laptop, running the same code as the browser. See `docs/evidence/browser-benchmark.json` for times inside Chrome.',
  '**AWS Lambda: not measured.** It needs a signed-in account on the deployed app. The seating screen shows the Lambda compute time after each signed-in solve.',
  '',
  ...chromeTable(),
  '## Emergency repair vs fresh re-solve (same input, same baseline plan)',
  '',
  '"Moved" counts previously seated, still-attending guests whose table or chair changed or who lost their seat.',
  '',
  '| Mode | Incident | Min-disruption moved | Max-comfort moved | Fresh re-solve moved | Retention (min-disruption) | Status | Time for both options + fresh (ms) |',
  '|---|---|---:|---:|---:|---:|---|---:|',
  ...reps.map((r) => `| ${r.mode} | ${r.incident} | ${r.minDisruptionMoved} | ${r.maxComfortMoved} | ${r.freshMoved} | ${r.retention} | ${r.status} | ${r.ms} |`),
  '',
  '## Baseline (v1 solver, measured earlier on a Linux machine)',
  '',
  'From `docs/evidence/baseline-audit.txt` (v1 solver): an occupied accessible table losing access made the v1 repair move **105** guests (fresh solve 409);',
  'with no accessible tables v1 reported a misleading "hall is short on seats".',
  '',
];
writeFileSync('docs/BENCHMARKS.md', md.join('\n'));
{
  const find = (mode: string, scenario: string) => rows.find((r) => r.mode === mode && r.scenario === scenario)!;
  const [t, c] = [find('Table', 'T01 sample wedding'), find('Chair', 'T01 sample wedding')];
  const valid = [t, c].reduce((s, r) => s + (r.hard ? 0 : +r.complete.split('/')[0]), 0);
  const full = rows.filter((r) => r.complete === `${r.runs}/${r.runs}` && !r.hard);
  const modes = (n: number) => new Set(full.filter((r) => r.guests === n).map((r) => r.mode)).size;
  const e = reps.find((r) => r.incident.startsWith('T09'))!;
  writeFileSync(
    'src/landing/benchmarks.json',
    JSON.stringify({ sampleGuests: t.guests, sampleRuns: t.runs + c.runs, validRuns: valid, solveMedianMs: t.medianMs, chairMedianMs: c.medianMs, largestGuests: Math.max(...full.map((r) => r.guests).filter((n) => modes(n) === 2)), emergency: { fresh: e.freshMoved, repair: e.minDisruptionMoved, retention: parseFloat(e.retention) } }, null, 2) + '\n',
  );
}
console.log('wrote docs/BENCHMARKS.md and src/landing/benchmarks.json');
