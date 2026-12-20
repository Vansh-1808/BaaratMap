/** Wedding-day incident presets. Each returns a NEW input; the original is never mutated. */
import type { Guest, SolveInput } from './types';
import { familyKey } from './units';
import { chairName, rowLabel, walkways, withChairLayout } from './chairs';

const clone = (i: SolveInput): SolveInput => JSON.parse(JSON.stringify(i));

export type Incident =
  | { kind: 'lateGuests'; family: string; names: string[]; tags?: Guest['tags'][] }
  | { kind: 'cancelFamily'; family: string }
  | { kind: 'heaterOff'; heaterId: string }
  | { kind: 'aisleBlocked'; tableId: string }
  | { kind: 'tableClosed'; tableId: string }
  | { kind: 'walkwayBlocked'; walkway: number } // Chair Mode: the route to every wheelchair space beside it
  | { kind: 'rowClosed'; row: number } // Chair Mode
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
    case 'walkwayBlocked': {
      const l = out.seating?.chairs;
      const hit = new Set(l ? walkways(l)[inc.walkway]?.spaces : []);
      if (l) l.verified = l.verified.filter((n) => !hit.has(n));
      break;
    }
    case 'rowClosed': {
      const l = out.seating?.chairs;
      if (l) return withChairLayout(out, { ...l, unavailable: [...l.unavailable, ...Array.from({ length: l.perRow }, (_, c) => chairName(inc.row, c))] });
      break;
    }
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
    case 'walkwayBlocked':
      return `${input.seating?.chairs ? walkways(input.seating.chairs)[inc.walkway]?.label : 'Aisle'} blocked`;
    case 'rowClosed':
      return `Row ${rowLabel(inc.row)} closed`;
    case 'newWheelchair':
      return `${input.guests.find((g) => g.id === inc.guestId)?.name ?? 'A guest'} now needs wheelchair space`;
    case 'rsvp':
      return `${input.guests.find((g) => g.id === inc.guestId)?.name ?? 'Guest'} RSVP → ${inc.rsvp}`;
  }
}
