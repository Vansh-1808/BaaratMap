// Deterministic, clearly synthetic fixtures for tests and benchmarks. No real people.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { guestsFromCsv } from '../shared/csv';
import { generateHall, generateVenue } from '../shared/venue';
import { generateChairVenue, tidyLayout } from '../shared/chairs';
import { recommendChairs } from '../shared/capacity';
import { seatUnitsOf } from '../shared/units';
import { DEFAULT_SETTINGS, type ChairLayout, type Guest, type SolveInput, type SolverSettings } from '../shared/types';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The original 434-row synthetic sample (428 attending). */
export function sampleGuests(): Guest[] {
  return guestsFromCsv(readFileSync(join(root, 'public/sample-guests.csv'), 'utf8'));
}

export function sampleInput(over: Partial<SolveInput> = {}, settings: Partial<SolverSettings> = {}): SolveInput {
  const tables = generateHall(44, 10, 6, { verifiedAccess: true });
  return {
    guests: sampleGuests(),
    tables,
    constraints: [],
    settings: { ...DEFAULT_SETTINGS, ...settings },
    ...over,
  };
}

export function sampleVenueInput(over: Partial<SolveInput> = {}, settings: Partial<SolverSettings> = {}): SolveInput {
  const tables = generateHall(44, 10, 6, { verifiedAccess: true });
  return { ...sampleInput({ tables, venue: generateVenue(tables) }, settings), ...over };
}

/** Seeded synthetic guest list of any size (families of 1–8, ~10% elders, ~1% wheelchair). */
export function syntheticGuests(n: number, seed = 1): Guest[] {
  let s = seed >>> 0 || 1;
  const rand = () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296);
  const out: Guest[] = [];
  let fam = 0;
  while (out.length < n) {
    fam++;
    const size = Math.min(n - out.length, 1 + Math.floor(rand() * 8));
    for (let k = 0; k < size; k++) {
      const tags: Guest['tags'] = [];
      if (k < 2 && rand() < 0.2) tags.push('elder');
      if (rand() < 0.012) tags.push('wheelchair');
      out.push({ id: `s${out.length + 1}`, name: `Guest ${out.length + 1}`, family: `Family ${fam}`, side: rand() < 0.5 ? 'bride' : 'groom', tags, rsvp: 'yes' });
    }
  }
  return out;
}

export function syntheticInput(n: number, seed = 1, settings: Partial<SolverSettings> = {}): SolveInput {
  const guests = syntheticGuests(n, seed);
  const units = guests.reduce((s, g) => s + (g.tags.includes('wheelchair') ? 2 : 1), 0);
  const count = Math.ceil((units * 1.05) / 10);
  const perRow = Math.max(4, Math.round(Math.sqrt(count * 1.5)));
  const tables = generateHall(count, 10, perRow, { verifiedAccess: true });
  // make sure there are enough accessible spaces for the synthetic wheelchair users
  const wheel = guests.filter((g) => g.tags.includes('wheelchair')).length;
  let spaces = tables.filter((t) => t.accessible).length * 2;
  for (const t of tables) {
    if (spaces >= wheel + 2) break;
    if (!t.accessible) {
      t.accessible = true;
      t.accessVerified = true;
      t.wheelchairSpaces = 2;
      spaces += 2;
    }
  }
  return { guests, tables, constraints: [], settings: { ...DEFAULT_SETTINGS, seed, ...settings } };
}

/** Chair Mode version of a guest list: recommended layout, all wheelchair spaces marked as checked. */
export function chairInput(guests: Guest[], layout: Partial<ChairLayout> = {}, settings: Partial<SolverSettings> = {}): SolveInput {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  const units = guests.filter((g) => g.rsvp !== 'no').reduce((n, g) => n + seatUnitsOf(g, s), 0);
  const wheel = guests.filter((g) => g.rsvp !== 'no' && g.tags.includes('wheelchair')).length;
  const base = recommendChairs(Math.ceil(units * 1.08), wheel + 2);
  const chairs = tidyLayout({ ...base, verified: base.accessible, ...layout });
  return { guests, tables: [], constraints: [], settings: s, seating: { mode: 'chair', chairs }, venue: generateChairVenue(chairs) };
}
