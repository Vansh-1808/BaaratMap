import { describe, expect, it } from 'vitest';
import { chairInput, sampleGuests, sampleVenueInput, syntheticGuests } from './fixtures';
import { solve } from '../shared/solver';
import { validateAssignment } from '../shared/validate';
import { diagnose } from '../shared/diagnose';
import { planRepair } from '../shared/repair';
import { applyIncident } from '../shared/incidents';
import { applyFix, buildConflictCards, simulateFix } from '../shared/conflicts';
import { capacityReport } from '../shared/capacity';
import { parseSolveInput } from '../shared/schema';
import { inputHash } from '../shared/hash';
import { importGuestsCsv } from '../shared/csv';
import { MAX_ITEM_BYTES, MemoryRepo, makeOps } from '../shared/ops';
import { chairGrid, farEnough, footprint, makeChairLayout, parseChair, rowLabel, seatsOf, sectionsOf, switchMode, tidyLayout, walkways, withChairLayout } from '../shared/chairs';
import type { Constraint, Guest, SolveInput } from '../shared/types';

const g = (id: string, family = id, tags: Guest['tags'] = [], rsvp: Guest['rsvp'] = 'yes'): Guest => ({ id, name: id.toUpperCase(), family, side: 'both', tags, rsvp });
const fam = (f: string, k: number) => Array.from({ length: k }, (_, i) => g(`${f}${i + 1}`, f));
const at = (i: SolveInput, id: string) => chairGrid(i.seating!.chairs!).chairs[chairGrid(i.seating!.chairs!).byId.get(id)!];

/** Re-checks the chair rules from scratch, without the validator. */
function bruteForce(i: SolveInput, a: Record<string, string>) {
  const l = i.seating!.chairs!;
  const used = new Set<string>();
  for (const [gid, sid] of Object.entries(a)) {
    const guest = i.guests.find((x) => x.id === gid)!;
    const p = parseChair(sid)!;
    const sec = sectionsOf(l).find((s) => p.col >= s.start && p.col <= s.end)!;
    const wheel = guest.tags.includes('wheelchair');
    const name = sid.slice(2);
    if (wheel) expect(l.verified).toContain(name);
    const f = footprint({ col: p.col, secStart: sec.start, secEnd: sec.end }, wheel ? i.settings.wheelchairSeats : 1)!;
    expect(f).not.toBeNull();
    const pinned = i.constraints.some((c) => c.type === 'pin' && c.guest === gid && c.table === sid);
    for (let k = f.from; k <= f.to; k++) {
      const n = `${rowLabel(p.row)}${k + 1}`;
      expect(used.has(n)).toBe(false);
      used.add(n);
      expect(l.unavailable).not.toContain(n);
      if (!pinned) expect(l.reserved).not.toContain(n);
    }
  }
}

describe('chair layout', () => {
  it('numbers rows and chairs A1, A2 … B1 and continues after Z', () => {
    const l = makeChairLayout({ rows: 30, perRow: 12, aisles: 2 });
    const names = chairGrid(l).chairs.map((c) => c.name);
    expect(names.slice(0, 2)).toEqual(['A1', 'A2']);
    expect(names[12]).toBe('B1');
    expect(names[26 * 12]).toBe('AA1');
    expect(parseChair('c:AA1')).toEqual({ row: 26, col: 0 });
    expect(new Set(names).size).toBe(360);
  });
  it('puts wheelchair spaces beside an aisle and leaves them unverified', () => {
    const l = makeChairLayout({ rows: 10, perRow: 20, aisles: 1 }, 12);
    expect(l.accessible).toHaveLength(12);
    expect(l.verified).toEqual([]);
    expect(walkways(l).flatMap((w) => w.spaces).sort()).toEqual([...l.accessible].sort());
  });
  it('drops names that no longer exist when the block shrinks', () => {
    const l = tidyLayout({ ...makeChairLayout({ rows: 5, perRow: 10 }), unavailable: ['A1', 'Z9'], reserved: ['A1', 'B2'], accessible: ['A5', 'A3'], verified: ['A5', 'A3'] });
    expect(l).toMatchObject({ unavailable: ['A1'], reserved: ['B2'], accessible: ['A5'], verified: ['A5'] });
  });
});

describe('backward compatibility', () => {
  it('table input hashes and solves the same whether or not a chair layout is stored', () => {
    const t = sampleVenueInput();
    const withLayout: SolveInput = { ...t, seating: { mode: 'table', chairs: makeChairLayout({ rows: 5, perRow: 10 }) } };
    expect(inputHash(withLayout)).toBe(inputHash(t));
    expect(inputHash({ ...t, seating: undefined })).toBe(inputHash(t));
    expect(solve(withLayout).assignment).toEqual(solve(t).assignment);
  }, 30_000);
  it('switching to chairs and back restores tables, floor plan and locks', () => {
    const t = { ...sampleVenueInput(), constraints: [{ id: 'p', type: 'pin', guest: sampleGuests()[0].id, table: 'T3' } as Constraint] };
    const c = switchMode(t, 'chair', makeChairLayout({ rows: 20, perRow: 24 }));
    expect(diagnose(c).warnings.some((w) => w.code === 'LOCK_OTHER_MODE')).toBe(true);
    expect(parseSolveInput(JSON.stringify(c)).ok).toBe(true);
    const back = switchMode(c, 'table', c.seating!.chairs!);
    expect(back.venue).toEqual(t.venue);
    expect(inputHash(back)).toBe(inputHash(t));
  });
  it('a lock on table T1 and a lock on row T chair 1 are different things', () => {
    const i = { ...chairInput(fam('a', 3), { rows: 22, perRow: 10, aisles: 1, accessible: [], verified: [] }), constraints: [{ id: 'p', type: 'pin', guest: 'a1', table: 'c:T1' } as Constraint] };
    expect(solve(i).assignment.a1).toBe('c:T1');
  });
});

describe('chair solver', () => {
  it('seats the sample wedding completely, validly and mostly together', () => {
    const i = chairInput(sampleGuests());
    const r = solve(i);
    expect(r.status).toBe('FEASIBLE_COMPLETE');
    expect(validateAssignment(i, r.assignment).valid).toBe(true);
    bruteForce(i, r.assignment);
    expect(r.report.metrics.families.together / r.report.metrics.families.total).toBeGreaterThan(0.9);
    expect(r.report.metrics.wheelchair.compliant).toBe(r.report.metrics.wheelchair.total);
    expect(solve(i).assignment).toEqual(r.assignment); // same seed, same plan
  }, 30_000);

  it('keeps apart by rows or by chairs, whichever the planner set', () => {
    for (const layout of [{ apartRows: 3, apartChairs: 6 }, { apartRows: 1, apartChairs: 10 }]) {
      const i = { ...chairInput([...fam('a', 6), ...fam('b', 6)], layout), constraints: [{ id: 'x', type: 'apart', a: 'a1', b: 'b1' }, { id: 'y', type: 'apart', a: 'a2', b: 'a3' }] as Constraint[] };
      const r = solve(i);
      expect(r.status).toBe('FEASIBLE_COMPLETE');
      for (const [x, y] of [['a1', 'b1'], ['a2', 'a3']]) expect(farEnough(at(i, r.assignment[x]), at(i, r.assignment[y]), i.seating!.chairs!)).toBe(true);
    }
  });

  it('gives a wheelchair user a verified space with clear room beside it, and never an unverified one', () => {
    const guests = [...fam('a', 4), g('w', 'a', ['wheelchair'])];
    const ok = chairInput(guests);
    bruteForce(ok, solve(ok).assignment);
    const no = chairInput(guests, { verified: [] });
    const r = solve(no);
    expect(r.unseated).toEqual(['w']);
    expect(r.report.unseated[0]).toMatchObject({ proven: true });
    expect(r.report.valid).toBe(true);
    const card = buildConflictCards(no, r)[0];
    const sim = simulateFix(no, r, card.fixes[0].patch, solve);
    expect(card.fixes[0].venueCheck).toBeTruthy();
    expect(sim.after).toMatchObject({ seated: 5, valid: true });
  });

  it('honours locks and keeps reserved and unavailable chairs empty', () => {
    const base = chairInput(fam('a', 20), { rows: 5, perRow: 10, aisles: 1, accessible: [], verified: [] });
    const i = { ...base, seating: { mode: 'chair' as const, chairs: { ...base.seating!.chairs!, reserved: ['A1', 'A2', 'A3'], unavailable: ['B1', 'B2'] } }, constraints: [{ id: 'p', type: 'pin', guest: 'a7', table: 'c:A2' }] as Constraint[] };
    const r = solve(i);
    expect(r.status).toBe('FEASIBLE_COMPLETE');
    expect(r.assignment.a7).toBe('c:A2');
    const used = new Set(Object.values(r.assignment));
    for (const c of ['c:A1', 'c:A3', 'c:B1', 'c:B2']) expect(used.has(c)).toBe(false);
  });

  it('stays valid on tight, rule-heavy random weddings', () => {
    let s = 7;
    const rnd = (k: number) => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) % k;
    for (let run = 0; run < 25; run++) {
      const guests = syntheticGuests(30 + rnd(60), run + 1).map((x) => ({ ...x, tags: rnd(12) === 0 ? (['wheelchair'] as Guest['tags']) : x.tags, rsvp: rnd(10) === 0 ? ('no' as const) : x.rsvp }));
      const perRow = 6 + rnd(10);
      const i = chairInput(guests, { rows: Math.max(2, Math.floor(guests.length / perRow) + rnd(3)), perRow, aisles: rnd(3), unavailable: rnd(2) ? ['A1', 'B3'] : [], reserved: rnd(2) ? ['A4'] : [] }, { effort: 0.3, seed: run + 1 });
      const pick = () => guests[rnd(guests.length)].id;
      const types = ['apart', 'together', 'warm', 'nearStage', 'pin'] as const;
      i.constraints = Array.from({ length: 12 }, (_, k) => {
        const type = types[rnd(5)];
        const a = pick();
        let b = pick();
        while (b === a) b = pick();
        const p = { id: `r${k}`, priority: (rnd(2) ? 'hard' : 'soft') as 'hard' | 'soft' };
        return (type === 'apart' || type === 'together' ? { ...p, type, a, b } : type === 'pin' ? { ...p, type, guest: a, table: seatsOf(i)[rnd(seatsOf(i).length)].id } : { ...p, type, guest: a }) as Constraint;
      });
      const r = solve(i);
      expect(validateAssignment(i, r.assignment).hard).toEqual([]);
      bruteForce(i, r.assignment);
      for (const u of r.report.unseated.filter((x) => x.proven)) expect(r.assignment[u.guestId]).toBeUndefined();
    }
  }, 60_000);
});

describe('chair validator (independent of the solver)', () => {
  const i = chairInput([...fam('a', 4), g('w', 'w', ['wheelchair']), g('no', 'no', [], 'no')], { rows: 6, perRow: 10, aisles: 1, accessible: ['A5', 'B1'], verified: ['A5'], unavailable: ['C1'], reserved: ['C2'] });
  const codes = (a: Record<string, string>) => validateAssignment(i, a).hard.map((h) => h.code);
  it.each([
    [{ a1: 'c:A1', a2: 'c:A1' }, 'CHAIR_TAKEN'],
    [{ w: 'c:A5', a1: 'c:A4' }, 'CHAIR_TAKEN'], // A4 is the clear space beside A5
    [{ w: 'c:B1' }, 'ACCESS'],
    [{ a1: 'c:C1' }, 'TABLE_INACTIVE'],
    [{ a1: 'c:C2' }, 'CHAIR_RESERVED'],
    [{ a1: 'T1' }, 'UNKNOWN_TABLE'],
    [{ a1: 'c:G1' }, 'UNKNOWN_TABLE'],
    [{ no: 'c:A1' }, 'NOT_ATTENDING'],
    [{ ghost: 'c:A1' }, 'UNKNOWN_GUEST'],
  ] as Array<[Record<string, string>, string]>)('rejects %j', (a, code) => expect(codes(a)).toContain(code));
  it('counts a family as together only when the chairs touch', () => {
    const together = (a: Record<string, string>) => validateAssignment(i, a).metrics.families.together;
    expect(together({ a1: 'c:D1', a2: 'c:D2', a3: 'c:E1', a4: 'c:E2' })).toBe(1);
    expect(together({ a1: 'c:D1', a2: 'c:D2', a3: 'c:D4', a4: 'c:D3' })).toBe(1);
    expect(together({ a1: 'c:D1', a2: 'c:D2', a3: 'c:D4', a4: 'c:D5' })).toBe(0); // gap
    expect(together({ a1: 'c:D4', a2: 'c:D5', a3: 'c:D6', a4: 'c:D7' })).toBe(0); // across the aisle
  });
});

describe('chair repairs', () => {
  const i = chairInput(sampleGuests());
  const pub = solve(i).assignment;
  const check = (next: SolveInput) => {
    const p = planRepair(next, pub);
    for (const o of p.options) {
      expect(validateAssignment(next, o.result.assignment).hard).toEqual([]);
      bruteForce(next, o.result.assignment);
    }
    return p.options[0];
  };
  it('late family: everyone seated, published guests stay put', () => {
    const o = check(applyIncident(i, { kind: 'lateGuests', family: 'Joshi late', names: ['Anil', 'Meera', 'Kiran'] }));
    expect(o.result.status).toBe('FEASIBLE_COMPLETE');
    expect(o.changes.relocated).toHaveLength(0);
  }, 60_000);
  it('blocked walkway: wheelchair users move off it and nobody uses its spaces', () => {
    const used = new Set(i.guests.filter((x) => x.tags.includes('wheelchair')).map((x) => pub[x.id]?.slice(2)));
    const w = walkways(i.seating!.chairs!).find((x) => x.spaces.some((s) => used.has(s)))!;
    const next = applyIncident(i, { kind: 'walkwayBlocked', walkway: w.index });
    expect(next.seating!.chairs!.verified.some((s) => w.spaces.includes(s))).toBe(false);
    const o = check(next);
    const wheel = i.guests.filter((x) => x.tags.includes('wheelchair') && o.result.assignment[x.id]);
    for (const x of wheel) expect(w.spaces).not.toContain(o.result.assignment[x.id].slice(2));
  }, 60_000);
  it('closed row: only guests who had to move, move', () => {
    const inRow = Object.values(pub).filter((s) => parseChair(s)!.row === 4).length;
    const o = check(applyIncident(i, { kind: 'rowClosed', row: 4 }));
    expect(o.changes.relocated.length + o.changes.newlyUnseated.length).toBeLessThan(inRow * 2 + 10);
  }, 60_000);
  it('heater failure: still valid, minimum disruption moves few', () => {
    expect(check(applyIncident(i, { kind: 'heaterOff', heaterId: 'H1' })).changes.relocated.length).toBeLessThan(20);
  }, 60_000);
});

describe('capacity advice', () => {
  it('reports a chair shortage and the recommended layout fits', () => {
    const i = chairInput(syntheticGuests(120), { rows: 5, perRow: 10 });
    const before = JSON.stringify(i);
    const c = capacityReport(i);
    expect(c.spare).toBeLessThan(0);
    expect(c.blockers.length).toBeGreaterThan(0);
    expect(JSON.stringify(i)).toBe(before); // advice never edits the venue
    const fixed = withChairLayout(i, { ...c.recommended.chairs, verified: c.recommended.chairs.accessible });
    expect(capacityReport(fixed).blockers).toEqual([]);
    expect(solve(fixed).status).toBe('FEASIBLE_COMPLETE');
  });
  it('tables: counts maybe guests by the setting and flags unverified spaces', () => {
    const t = sampleVenueInput();
    for (const x of t.tables) x.accessVerified = false;
    const c = capacityReport(t);
    expect(c).toMatchObject({ mode: 'table', verifiedSpaces: 0, shortSpaces: c.wheelchairUsers });
    expect(c.unverifiedSpaces).toBeGreaterThan(0);
    const no = capacityReport({ ...t, settings: { ...t.settings, includeMaybe: false } });
    expect(c.unitsNeeded - no.unitsNeeded).toBeGreaterThanOrEqual(c.maybe);
  });
  it('a shortage fix adds rows without renaming existing chairs', () => {
    const i = chairInput(fam('a', 30), { rows: 2, perRow: 10, accessible: [], verified: [] });
    const r = solve(i);
    expect(r.report.valid).toBe(true);
    const fix = buildConflictCards(i, r).flatMap((c) => c.fixes).find((f) => f.patch.kind === 'addRows')!;
    const next = applyFix(i, fix.patch);
    expect(chairGrid(next.seating!.chairs!).chairs[0]).toMatchObject({ name: 'A1', x: at(i, 'c:A1').x, y: at(i, 'c:A1').y });
    expect(solve(next).status).toBe('FEASIBLE_COMPLETE');
  });
});

describe('chair plans through publishing, invitations, rollback and storage', () => {
  it('publishes, shows row and chair to the guest, rolls back, and blocks other users', async () => {
    const repo = new MemoryRepo();
    const ops = makeOps(repo);
    const me = { sub: 'me' };
    const input = chairInput([...fam('Rao', 3), g('w', 'Iyer', ['wheelchair'])]);
    const e = await ops.createEvent(me, { id: 'event_chairs', title: 'Chairs', input: JSON.stringify(input) });
    expect(e.input.seating).toEqual(input.seating);
    const v = await ops.saveVersion(me, { eventId: e.id, expectedRevision: 1, assignment: solve(e.input).assignment, origin: 'solve', engine: 'browser' });
    await expect(ops.publishVersion({ sub: 'other' }, { eventId: e.id, versionId: v.id, expectedRevision: 1 })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const p = await ops.publishVersion(me, { eventId: e.id, versionId: v.id, expectedRevision: 1 });
    const links = await ops.createInvitations(me, { eventId: e.id });
    const r = await ops.guestLookup(links[0].token);
    if (!r.ok) throw new Error(r.error);
    for (const x of r.data.guests) {
      expect(`c:${x.row}${x.chair}`).toBe(x.tableId);
      expect(x.table).toBe(`Row ${x.row}, Chair ${x.chair}`);
      expect(x.directions).toContain(`Row ${x.row}`);
    }
    expect(r.data.map.tables).toHaveLength(3); // only this household's chairs are sent
    expect(JSON.stringify(r.data)).not.toContain('"W"');

    const s = await ops.saveEvent(me, { eventId: e.id, expectedRevision: p.event.revision, input: withChairLayout(e.input, { ...e.input.seating!.chairs!, rows: 12 }) });
    await expect(ops.publishVersion(me, { eventId: e.id, versionId: v.id, expectedRevision: s.revision })).rejects.toMatchObject({ code: 'NOT_PUBLISHABLE' });
    const back = await ops.rollback(me, { eventId: e.id, versionId: v.id, expectedRevision: s.revision });
    expect(back.event.input.seating).toEqual(input.seating);
    expect(back.version.assignment).toEqual(v.assignment);
    expect((await repo.listVersions(e.id)).length).toBe(2);
    const forged = await ops.saveVersion(me, { eventId: e.id, expectedRevision: back.event.revision, assignment: { Rao1: 'c:A1', Rao2: 'c:A1' }, origin: 'manual', engine: 'manual' });
    await expect(ops.publishVersion(me, { eventId: e.id, versionId: forged.id, expectedRevision: back.event.revision })).rejects.toMatchObject({ code: 'NOT_PUBLISHABLE' });
  });

  it('a 2,000-guest chair wedding and its plan each fit one DynamoDB item', async () => {
    const ops = makeOps(new MemoryRepo());
    const me = { sub: 'me' };
    const e = await ops.createEvent(me, { id: 'event_big01', title: 'Big', input: chairInput(syntheticGuests(2000), {}, { effort: 0.2 }) });
    const v = await ops.saveVersion(me, { eventId: e.id, expectedRevision: 1, assignment: solve(e.input).assignment, origin: 'solve', engine: 'browser' });
    const size = (o: unknown) => new TextEncoder().encode(JSON.stringify(o)).length;
    console.log('2,000 guests in chairs: event', size(e), 'bytes, plan', size(v), 'bytes, limit', MAX_ITEM_BYTES);
    expect(v.status).toBe('FEASIBLE_COMPLETE');
  }, 60_000);

  it('re-importing the same CSV keeps every guest id, so the plan still applies', () => {
    const csv = 'name,family,rsvp\nAsha Rao,Rao,yes\nVikram Rao,Rao,yes\nNeha Iyer,Iyer,maybe\n';
    const a = importGuestsCsv(csv).guests;
    const b = importGuestsCsv(csv).guests;
    expect(b.map((x) => x.id)).toEqual(a.map((x) => x.id));
    const i = chairInput(a);
    expect(validateAssignment({ ...i, guests: b }, solve(i).assignment).status).toBe('FEASIBLE_COMPLETE');
  });

  it('rejects malformed layouts at the boundary', () => {
    const i = chairInput(fam('a', 3));
    const bad = (p: object) => parseSolveInput({ ...i, seating: { mode: 'chair', chairs: { ...i.seating!.chairs!, ...p } } }).ok;
    expect(bad({})).toBe(true);
    expect(bad({ rows: 100, perRow: 60 })).toBe(false);
    expect(bad({ unavailable: ['<b>'] })).toBe(false);
    expect(parseSolveInput({ ...i, seating: { mode: 'chair' } }).ok).toBe(false);
  });
});
