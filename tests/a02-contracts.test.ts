// A02 — strict input contracts and safe CSV import/export
import { describe, expect, it } from 'vitest';
import { parseSolveInput } from '../shared/schema';
import { csvCell, guestsToCsv, importGuestsCsv, parseCsv } from '../shared/csv';
import { sampleInput } from './fixtures';
import { LIMITS } from '../shared/types';

describe('schema validation (parseSolveInput)', () => {
  it('accepts the original 428-attendee sample', () => {
    const r = parseSolveInput(sampleInput());
    expect(r.ok).toBe(true);
  });
  it('accepts a JSON string (AppSync AWSJSON) and rejects malformed JSON', () => {
    expect(parseSolveInput(JSON.stringify(sampleInput())).ok).toBe(true);
    const bad = parseSolveInput('{"guests": [');
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.errors[0]).toMatch(/not valid JSON/);
  });
  it('rejects duplicate guest and table ids', () => {
    const i = sampleInput();
    i.guests[1] = { ...i.guests[1], id: i.guests[0].id };
    i.tables[1] = { ...i.tables[1], id: i.tables[0].id };
    const r = parseSolveInput(i);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.join('\n')).toMatch(/duplicate guest id/);
      expect(r.errors.join('\n')).toMatch(/duplicate table id/);
    }
  });
  it('rejects negative / fractional capacity, bad RSVP, unknown tag and bad settings', () => {
    const i = sampleInput();
    (i.tables[0] as any).capacity = -1;
    (i.tables[1] as any).capacity = 2.5;
    (i.guests[0] as any).rsvp = 'perhaps';
    (i.guests[1] as any).tags = ['ghost'];
    (i.settings as any).effort = 99;
    const r = parseSolveInput(i);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      const all = r.errors.join('\n');
      expect(all).toMatch(/capacity cannot be negative/);
      expect(all).toMatch(/whole number/);
      expect(all).toMatch(/rsvp/);
      expect(all).toMatch(/tags/);
      expect(all).toMatch(/effort/);
    }
  });
  it('rejects rules pointing at unknown guests/tables and self-pairs', () => {
    const i = sampleInput();
    const g = i.guests[0].id;
    i.constraints = [
      { id: 'r1', type: 'apart', a: g, b: g },
      { id: 'r2', type: 'together', a: g, b: 'nobody' },
      { id: 'r3', type: 'pin', guest: g, table: 'T999' },
    ];
    const r = parseSolveInput(i);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      const all = r.errors.join('\n');
      expect(all).toMatch(/themself/);
      expect(all).toMatch(/unknown guest "nobody"/);
      expect(all).toMatch(/unknown table "T999"/);
    }
  });
  it('rejects oversized requests', () => {
    const i = sampleInput();
    const many = Array.from({ length: LIMITS.maxGuests + 1 }, (_, k) => ({ ...i.guests[0], id: `x${k}` }));
    const r = parseSolveInput({ ...i, guests: many });
    expect(r.ok).toBe(false);
    const huge = parseSolveInput('x'.repeat(LIMITS.maxPayloadBytes + 10));
    expect(huge.ok).toBe(false);
  });
  it('handles an empty event without crashing', () => {
    const i = sampleInput();
    expect(parseSolveInput({ ...i, guests: [], tables: [] }).ok).toBe(true);
  });
});

describe('CSV import', () => {
  it('imports the sample with stable ids (re-import gives the same ids)', () => {
    const csv = guestsToCsv(sampleInput().guests).replace(/^id,/, 'x,');
    const a = importGuestsCsv(csv);
    const b = importGuestsCsv(csv);
    expect(a.guests.length).toBe(434);
    expect(a.guests.map((g) => g.id)).toEqual(b.guests.map((g) => g.id));
  });
  it('handles quoted commas, escaped quotes, multiline cells and BOM', () => {
    const csv = '\ufeffname,family,side,tags,rsvp\n"Verma, Anil","The ""Big"" Family",groom,elder,yes\n"Line\nBreak",F,bride,,maybe\n';
    const r = importGuestsCsv(csv);
    expect(r.errors).toEqual([]);
    expect(r.guests[0].name).toBe('Verma, Anil');
    expect(r.guests[0].family).toBe('The "Big" Family');
    expect(r.guests[1].name).toBe('Line Break');
  });
  it('reports row-numbered problems: missing name, bad RSVP, unknown tag, duplicate id', () => {
    const csv = 'id,name,family,side,tags,rsvp\na1,Asha,F,bride,elder,yes\na2,,F,bride,,yes\na1,Dup,F,bride,,yes\na3,Ravi,F,martian,ghost,perhaps\n';
    const r = importGuestsCsv(csv);
    expect(r.guests.map((g) => g.id)).toEqual(['a1', 'a3']);
    expect(r.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ line: 3, field: 'name' }),
        expect.objectContaining({ line: 4, field: 'id' }),
      ]),
    );
    expect(r.warnings.map((w) => w.field)).toEqual(expect.arrayContaining(['side', 'tags', 'rsvp']));
    expect(r.warnings.find((w) => w.field === 'rsvp')!.line).toBe(5);
  });
  it('rejects empty and oversized files', () => {
    expect(importGuestsCsv('').errors[0].message).toMatch(/empty/);
    expect(importGuestsCsv('name\n' + 'a\n'.repeat(LIMITS.maxCsvBytes)).errors[0].message).toMatch(/larger/);
  });
  it('strips control/bidi characters from names', () => {
    const r = importGuestsCsv('name,family\nA\u202Esha\u0007,F\n');
    expect(r.guests[0].name).toBe('Asha');
  });
  it('parser keeps line numbers for multiline rows', () => {
    const { lineOf } = parseCsv('a,b\n"x\ny",z\nq,r\n');
    expect(lineOf).toEqual([1, 2, 4]);
  });
});

describe('CSV export safety', () => {
  it('neutralises formula injection', () => {
    for (const evil of ['=HYPERLINK("http://x")', '+1+1', '-2', '@SUM(A1)', '\tx']) expect(csvCell(evil).replace(/^"/, '')[0]).toBe("'");
  });
  it('quotes commas, quotes and newlines', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('two\nlines')).toBe('"two\nlines"');
  });
  it('round-trips a tricky export', () => {
    const g = [{ id: 'z1', name: '=cmd, "evil"', family: 'F\nG', side: 'both' as const, tags: [], rsvp: 'yes' as const }];
    const back = importGuestsCsv(guestsToCsv(g));
    expect(back.guests[0].id).toBe('z1');
    expect(back.guests[0].name).toBe(`'=cmd, "evil"`);
  });
});
