// Small definitional helpers shared by the optimizer, validator and diagnosis.
import type { Constraint, Guest, SolverSettings } from './types';

export const isAttending = (g: Guest, includeMaybe: boolean) => g.rsvp === 'yes' || (includeMaybe && g.rsvp === 'maybe');

export function attendingGuests(guests: Guest[], includeMaybe: boolean): Guest[] {
  return guests.filter((g) => isAttending(g, includeMaybe));
}

export const isWheelchair = (g: Guest) => g.tags.includes('wheelchair');

export function seatUnitsOf(g: Guest, settings: Pick<SolverSettings, 'wheelchairSeats'>): number {
  if (g.seatUnits && g.seatUnits > 0) return g.seatUnits;
  return isWheelchair(g) ? Math.max(1, settings.wheelchairSeats) : 1;
}

export const familyKey = (g: Guest) => (g.family || `__solo_${g.id}`).trim().toLowerCase();

export const pairKey = (c: Constraint) =>
  c.type === 'apart' || c.type === 'together' ? `${c.type}:${[c.a, c.b].sort().join('|')}` : c.type === 'pin' ? `pin:${c.guest}` : `${c.type}:${c.guest}`;
