// Quick regression test for the solver: npx tsx scripts/test-solver.ts
import { readFileSync } from 'node:fs';
import { guestsFromCsv } from '../shared/csv';
import { generateHall, solve } from '../shared/solver';
import { parseRulesOffline } from '../shared/rules';
import { DEFAULT_SETTINGS } from '../shared/types';

let failed = 0;
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!ok) failed++;
};

const guests = guestsFromCsv(readFileSync('public/sample-guests.csv', 'utf8'));
const tables = generateHall(44, 10, 6, { verifiedAccess: true });
const rules = parseRulesOffline(
  [
    'Keep Ramesh uncle and Suresh uncle apart',
    'Kamala Kapoor and Gopal Kapoor near the stage',
    'Keep Saraswati Iyer away from the door',
    'Seat Rohan Kamath with Aarav Kapoor',
    'Some sentence the parser cannot read',
  ].join('\n'),
  guests,
);
console.log('parsed constraints:', rules.constraints.map((c) => c.type).join(', '), '| unmatched:', rules.unmatched);
check(rules.constraints.filter((c) => c.type === 'apart').length === 1, 'apart rule parsed');
check(rules.constraints.filter((c) => c.type === 'nearStage').length === 2, 'near-stage rules parsed');
check(rules.constraints.filter((c) => c.type === 'warm').length === 1, 'warm rule parsed');
check(rules.constraints.filter((c) => c.type === 'together').length === 1, 'together rule parsed');
check(rules.unmatched.length === 1, 'unreadable sentence reported');

const r = solve({ guests, tables, constraints: rules.constraints, settings: DEFAULT_SETTINGS });
console.log('stats', r.stats, 'score', r.score);
console.log('issues:', r.issues.slice(0, 8).map((i) => `[${i.severity}] ${i.message}`).join('\n  '));
check(r.hardViolations === 0, 'no hard violations');
check(r.unseated.length === 0, 'everyone seated');

const byId = new Map(guests.map((g) => [g.id, g]));
const find = (name: string) => guests.find((g) => g.name === name)!.id;
check(r.assignment[find('Ramesh Kamath')] !== r.assignment[find('Suresh Kamath')], 'uncles at different tables');
for (const name of ['Kamala Kapoor', 'Gopal Kapoor']) {
  const t = tables.find((t) => t.id === r.assignment[find(name)])!;
  check(t.nearStage, `${name} near the stage (${t.name})`);
}
const sar = tables.find((t) => t.id === r.assignment[find('Saraswati Iyer')])!;
check(sar.zone !== 'draughty', `Saraswati Iyer away from the door (${sar.name}, ${sar.zone})`);
check(r.assignment[find('Rohan Kamath')] === r.assignment[find('Aarav Kapoor')], 'Rohan Kamath seated with Aarav Kapoor');
for (const g of guests) {
  if (!g.tags.includes('wheelchair') || !r.assignment[g.id]) continue;
  const t = tables.find((t) => t.id === r.assignment[g.id])!;
  check(t.accessible, `${g.name} (wheelchair) at accessible ${t.name}`);
}
const load = new Map<string, number>();
for (const [gid, tid] of Object.entries(r.assignment)) {
  load.set(tid, (load.get(tid) ?? 0) + (byId.get(gid)!.tags.includes('wheelchair') ? 2 : 1));
}
check([...load.entries()].every(([tid, l]) => l <= tables.find((t) => t.id === tid)!.capacity), 'no table over capacity');

// Last-minute RSVP: a family of 4 cancels, a new family of 5 confirms -> re-solve should move few people
const g2 = guests.map((g) => ({ ...g }));
// pick a family of 5+ that was seated at one table, and cancel it
const famTables = new Map<string, Set<string>>();
for (const g of guests) if (r.assignment[g.id]) {
  if (!famTables.has(g.family)) famTables.set(g.family, new Set());
  famTables.get(g.family)!.add(r.assignment[g.id]);
}
const cancelFam = [...famTables.entries()].find(
  ([f, ts]) => ts.size === 1 && guests.filter((g) => g.family === f).length >= 5 && !f.includes('Groom') && !f.includes('Bride'),
)![0];
console.log('cancelling', cancelFam);
g2.filter((g) => g.family === cancelFam).forEach((g) => (g.rsvp = 'no'));
for (let k = 0; k < 5; k++) g2.push({ id: `new${k}`, name: `Late Guest ${k + 1}`, family: 'Late Bhat family', side: 'groom', tags: k === 0 ? ['elder'] : [], rsvp: 'yes' });
const r2 = solve({ guests: g2, tables, constraints: rules.constraints, settings: DEFAULT_SETTINGS, previous: r.assignment });
console.log(`re-solve: moved ${r2.moved.length}, ms ${r2.stats.ms}, hard ${r2.hardViolations}`);
check(r2.hardViolations === 0, 're-solve has no hard violations');
check(r2.moved.length <= 15, 're-solve moves only a few people');
check(new Set(g2.filter((g) => g.family === 'Late Bhat family').map((g) => r2.assignment[g.id])).size <= 2, 'late family seated together-ish');

// Late couple with no cancellation -> should still sit together
const g3 = [...guests, { id: 'lc1', name: 'Mohan Bhat', family: 'Bhat (Late)', side: 'groom' as const, tags: [], rsvp: 'yes' as const }, { id: 'lc2', name: 'Leela Bhat', family: 'Bhat (Late)', side: 'groom' as const, tags: [], rsvp: 'yes' as const }];
const r3 = solve({ guests: g3, tables, constraints: rules.constraints, settings: DEFAULT_SETTINGS, previous: r.assignment });
console.log(`late couple: moved ${r3.moved.length}`);
check(r3.assignment.lc1 === r3.assignment.lc2, 'late couple seated together');
check(r3.hardViolations === 0, 'late couple re-solve has no hard violations');

// Over-full hall: report unseated instead of breaking rules
const small = solve({ guests, tables: generateHall(30, 10, 6, { verifiedAccess: true }), constraints: rules.constraints, settings: DEFAULT_SETTINGS });
check(small.unseated.length > 0 && small.issues[0].severity === 'hard', 'too-small hall reports unseated guests');

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
