// Regression tests for the problems found while reviewing the hosted site.
import { describe, expect, it, vi } from 'vitest';
import { importGuestsCsv } from '../shared/csv';
import { applyIncident } from '../shared/incidents';
import { planRepair } from '../shared/repair';
import { draftStatus, parseRuleDrafts } from '../shared/rules';
import { solve } from '../shared/solver';
import type { Guest } from '../shared/types';
import { lookupInvitation } from '../src/lib/backend';
import { sampleGuests, sampleVenueInput } from './fixtures';

describe('guest links', () => {
  const view = (title: string) => ({ ok: true as const, data: { eventTitle: title } as never });
  const no = (error: string) => ({ ok: false as const, error });
  it('a link made in this browser opens even when AWS is configured', async () => {
    const cloud = { guestLookup: vi.fn(async () => no('invalid')) };
    expect(await lookupInvitation('t', { guestLookup: async () => view('local') }, cloud)).toEqual(view('local'));
    expect(cloud.guestLookup).not.toHaveBeenCalled();
  });
  it('a link this browser does not know goes to AWS; a revoked local link does not', async () => {
    const cloud = { guestLookup: vi.fn(async () => view('cloud')) };
    expect(await lookupInvitation('t', { guestLookup: async () => no('invalid') }, cloud)).toEqual(view('cloud'));
    expect(await lookupInvitation('t', { guestLookup: async () => no('revoked') }, cloud)).toEqual(no('revoked'));
    expect(cloud.guestLookup).toHaveBeenCalledTimes(1);
  });
  it('without AWS the local answer stands', async () => {
    expect(await lookupInvitation('t', { guestLookup: async () => no('invalid') }, null)).toEqual(no('invalid'));
  });
});

describe('wedding-day repairs', () => {
  const base = sampleVenueInput();
  const published = solve(base);
  it.each(['H1', 'H2', 'H3', 'H4', 'H5', 'H6'])('heater %s fails: maximum comfort warms more elders, minimum disruption moves nobody', (heaterId) => {
    const plan = planRepair(applyIncident(base, { kind: 'heaterOff', heaterId }), published.assignment);
    const [min, max] = plan.options;
    expect(min.changes.relocated.length).toBe(0);
    expect(max.result.status).toBe('FEASIBLE_COMPLETE');
    expect(max.result.report.metrics.elders.warm).toBeGreaterThan(min.result.report.metrics.elders.warm);
    expect(max.changes.relocated.length).toBeLessThanOrEqual(40);
    expect(plan.why).toMatch(/elder/);
  });
  it('a closed table with no spare seats: wheelchair users and elders keep a seat, and nothing is recommended', () => {
    for (const t of ['T1', 'T3', 'T6', 'T7', 'T20']) {
      const input = applyIncident(base, { kind: 'tableClosed', tableId: t });
      const plan = planRepair(input, published.assignment);
      expect(plan.publishable).toBe(false);
      expect(plan.why).toMatch(/Neither option can be published/);
      for (const o of plan.options) {
        expect(o.result.report.valid).toBe(true);
        expect(o.changes.relocated.length).toBeLessThanOrEqual(40);
        const left = input.guests.filter((g) => o.result.unseated.includes(g.id));
        expect(left.length).toBeGreaterThan(0);
        expect(left.filter((g) => g.tags.includes('wheelchair') || g.tags.includes('elder'))).toEqual([]);
      }
    }
  });
});

describe('CSV files people really have', () => {
  const names = (text: string) => importGuestsCsv(text).guests.map((g) => g.name);
  it('accepts common column titles and RSVP wording', () => {
    const r = importGuestsCsv("Guest Name,Family,RSVP Status,Side\nAsha Rao,Rao,Confirmed,Bride's side\nVikram Rao,Rao,Declined,groom\n");
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.guests.map((g) => [g.name, g.family, g.rsvp, g.side])).toEqual([['Asha Rao', 'Rao', 'yes', 'bride'], ['Vikram Rao', 'Rao', 'no', 'groom']]);
  });
  it('joins first and last name columns', () => {
    const r = importGuestsCsv('First Name,Last Name,Household\nAsha,Rao,Rao (Pune)\n');
    expect(r.guests[0]).toMatchObject({ name: 'Asha Rao', family: 'Rao (Pune)' });
  });
  it('reads semicolon and tab files', () => {
    expect(names('name;family;tags\nAsha Rao;Rao;elder,vip\n')).toEqual(['Asha Rao']);
    expect(importGuestsCsv('name;family;tags\nAsha Rao;Rao;elder,vip\n').guests[0].tags).toEqual(['elder', 'vip']);
    expect(names('name\tfamily\nAsha Rao\tRao\n')).toEqual(['Asha Rao']);
  });
  it('a comma file without a header is not mistaken for a semicolon file', () => {
    const r = importGuestsCsv('Asha Rao,"elder;vip;wheelchair"\n');
    expect(r.guests[0].name).toBe('Asha Rao');
  });
  it('refuses Excel and other binary files, and tables without a name column', () => {
    for (const t of ['PK\u0003\u0004 workbook', '%PDF-1.7', 'n\u0000a\u0000m\u0000e\u0000']) {
      const r = importGuestsCsv(t);
      expect(r.guests).toEqual([]);
      expect(r.errors[0].message).toMatch(/not a CSV/);
    }
    expect(importGuestsCsv('Person,Family,RSVP\nAsha,Rao,yes\n').errors[0].message).toMatch(/No name column/);
  });
});

describe('wishes the built-in reader understands', () => {
  const guests = sampleGuests();
  const one = (text: string, list: Guest[] = guests) => {
    const p = parseRuleDrafts(text, list);
    return p.drafts.length === 1 ? { type: p.drafts[0].type, people: p.drafts[0].participants.map((x) => x.phrase), priority: p.drafts[0].priority } : null;
  };
  it.each([
    ['Ramesh uncle and Suresh uncle must never share a table', 'apart', 2],
    ['Never seat Ramesh uncle with Suresh uncle', 'apart', 2],
    ["Don't keep Ramesh uncle and Suresh uncle together", 'apart', 2],
    ['Keep Ramesh uncle away from Suresh uncle', 'apart', 2],
    ['Ramesh Kamath ko Suresh Kamath ke saath mat bithana', 'apart', 2],
    ['Ramesh uncle aur Suresh uncle ko saath mat bithana', 'apart', 2],
    ['Kamala Kapoor must sit with Gopal Kapoor', 'together', 2],
    ['Kamala Kapoor and Gopal Kapoor should share a table', 'together', 2],
    ["Don't keep Kamala Kapoor and Gopal Kapoor apart", 'together', 2],
    ['Kamala Kapoor ko Gopal Kapoor ke saath bithao', 'together', 2],
    ['Mummy ji ko garam jagah do', 'warm', 1],
    ["Don't seat Kamala Kapoor near the door", 'warm', 1],
    ['दादी को हीटर के पास बिठाओ', 'warm', 1],
    ['दादी को दरवाज़े से दूर रखो', 'warm', 1],
  ])('%s', (text, type, people) => {
    const r = one(text);
    expect(r?.type).toBe(type);
    expect(r?.people).toHaveLength(people as number);
  });
  it('"must" and "never" make a rule mandatory', () => {
    expect(one('Ramesh uncle and Suresh uncle must never share a table')?.priority).toBe('hard');
    expect(one('Kamala Kapoor must sit with Gopal Kapoor')?.priority).toBe('hard');
  });
  it('relationship words still ask who is meant', () => {
    for (const t of ['Mummy ji ko garam jagah do', 'दादी को हीटर के पास बिठाओ']) expect(draftStatus(parseRuleDrafts(t, guests).drafts[0])).toBe('needs_choice');
  });
  it('names in Hindi script match a Hindi guest list', () => {
    const list: Guest[] = ['रमेश शर्मा', 'सुरेश शर्मा'].map((name, k) => ({ id: `h${k}`, name, family: 'शर्मा', side: 'both', tags: [], rsvp: 'yes' }));
    const d = parseRuleDrafts('रमेश शर्मा और सुरेश शर्मा को अलग अलग टेबल पर बिठाओ', list).drafts[0];
    expect(d.type).toBe('apart');
    expect(d.participants.map((p) => p.guestId)).toEqual(['h0', 'h1']);
    expect(draftStatus(d)).toBe('ready');
  });
  it('a household near the stage means everyone in it, unless two households match', () => {
    const list: Guest[] = [['a', 'Iyer'], ['b', 'Iyer'], ['c', 'Rao (Pune)'], ['d', 'Rao (Delhi)']].map(([id, family]) => ({ id, name: `Guest ${id}`, family, side: 'both', tags: [], rsvp: 'yes' }));
    const iyer = parseRuleDrafts('Seat the Iyer family near the stage', list).drafts[0];
    expect(iyer.participants.map((p) => p.guestId)).toEqual(['a', 'b']);
    expect(draftStatus(iyer)).toBe('ready');
    expect(draftStatus(parseRuleDrafts('Seat the Rao family near the stage', list).drafts[0])).not.toBe('ready');
  });
  it('does not guess at wishes it has no rule for', () => {
    for (const t of ['Vegetarian guests at table 5', "Don't seat Kamala Kapoor near the stage", 'Serve gulab jamun with ice cream', 'Seat Kamala Kapoor near the door']) expect(one(t)).toBeNull();
  });
});
