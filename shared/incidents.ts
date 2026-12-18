/** Wedding-day incident presets. Each returns a NEW input; the original is never mutated. */
import type { Guest, SolveInput } from './types';
import { familyKey } from './units';

const clone = (i: SolveInput): SolveInput => JSON.parse(JSON.stringify(i));

export type Incident =
  | { kind: 'lateGuests'; family: string; names: string[]; tags?: Guest['tags'][] }
  | { kind: 'cancelFamily'; family: string }
  | { kind: 'heaterOff'; heaterId: string }
  | { kind: 'aisleBlocked'; tableId: string }
  | { kind: 'tableClosed'; tableId: string }
  | { kind: 'newWheelchair'; guestId: string }
  | { kind: 'rsvp'; guestId: string; rsvp: Guest['rsvp'] };

let lateCounter = 0;
export function applyIncident(input: SolveInput, inc: Incident): SolveInput {
  const out = clone(input);
  switch (inc.kind) {
    case 'lateGuests': {
      inc.names.forEach((name, k) => {
        out.guests.push({ id: `late_${Date.now().toString(36)}_${lateCounter++}`, name, family: inc.family, side: 'both', tags: inc.tags?.[k] ?? [], rsvp: 'yes' });
      });
      break;
    }
    case 'cancelFamily':
      for (const g of out.guests) if (familyKey(g) === inc.family.trim().toLowerCase() || g.family === inc.family) g.rsvp = 'no';
      break;
    case 'heaterOff':
      if (out.venue) for (const f of out.venue.features) if (f.id === inc.heaterId) f.active = false;
      break;
    case 'aisleBlocked':
      for (const t of out.tables) if (t.id === inc.tableId) t.accessVerified = false;
      break;
    case 'tableClosed':
      for (const t of out.tables) if (t.id === inc.tableId) t.active = false;
      break;
    case 'newWheelchair':
      for (const g of out.guests) if (g.id === inc.guestId && !g.tags.includes('wheelchair')) g.tags = [...g.tags, 'wheelchair'];
      break;
    case 'rsvp':
      for (const g of out.guests) if (g.id === inc.guestId) g.rsvp = inc.rsvp;
      break;
  }
  return out;
}

export function describeIncident(inc: Incident, input: SolveInput): string {
  const tname = (id: string) => input.tables.find((t) => t.id === id)?.name ?? id;
  switch (inc.kind) {
    case 'lateGuests':
      return `${inc.names.length} late guest(s) confirmed (${inc.family})`;
    case 'cancelFamily':
      return `${inc.family} family cancelled`;
    case 'heaterOff':
      return `${input.venue?.features.find((f) => f.id === inc.heaterId)?.label ?? inc.heaterId} failed`;
    case 'aisleBlocked':
      return `Accessible aisle at ${tname(inc.tableId)} blocked`;
    case 'tableClosed':
      return `${tname(inc.tableId)} closed`;
    case 'newWheelchair':
      return `${input.guests.find((g) => g.id === inc.guestId)?.name ?? 'A guest'} now needs wheelchair space`;
    case 'rsvp':
      return `${input.guests.find((g) => g.id === inc.guestId)?.name ?? 'Guest'} RSVP → ${inc.rsvp}`;
  }
}
