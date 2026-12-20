/**
 * Guest invitations: high-entropy opaque tokens, stored only as SHA-256 hashes.
 * A token is scoped to one event + one household (family) and can expire or be revoked.
 * The guest view only ever reads the PUBLISHED version and returns the minimum fields.
 */
import type { ChairLayout, Guest, SolveInput, Table, Venue } from './types';
import { familyKey } from './units';
import { tableXY } from './venue';
import { chairGrid, isChairMode, rowLabel, seatLabel, seatsOf, sectionsOf, type Chair } from './chairs';
import type { EventDoc, PlanVersion } from './plan';

export interface Invitation {
  tokenHash: string;
  eventId: string;
  householdKey: string; // familyKey of the household
  householdLabel: string;
  guestIds: string[];
  createdAt: string;
  expiresAt: string;
  revokedAt?: string;
}

export function newToken(): string {
  const b = new Uint8Array(32); // 256 bits
  globalThis.crypto.getRandomValues(b);
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function hashToken(token: string): Promise<string> {
  const d = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(d), (x) => x.toString(16).padStart(2, '0')).join('');
}

export const isTokenFormat = (t: string) => /^[A-Za-z0-9_-]{43}$/.test(t);

/** One invitation per attending household. Returns the plain tokens ONCE (only hashes are stored). */
export async function createInvitations(event: EventDoc, guests: Guest[], days = 30, now = new Date()): Promise<{ invitations: Invitation[]; tokens: Array<{ token: string; householdLabel: string; guestIds: string[] }> }> {
  const households = new Map<string, Guest[]>();
  for (const g of guests) {
    if (g.rsvp === 'no') continue;
    const k = familyKey(g);
    if (!households.has(k)) households.set(k, []);
    households.get(k)!.push(g);
  }
  const invitations: Invitation[] = [];
  const tokens: Array<{ token: string; householdLabel: string; guestIds: string[] }> = [];
  for (const [k, members] of households) {
    const token = newToken();
    const guestIds = members.map((m) => m.id);
    invitations.push({
      tokenHash: await hashToken(token),
      eventId: event.id,
      householdKey: k,
      householdLabel: members[0].family || members[0].name,
      guestIds,
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + days * 86400_000).toISOString(),
    });
    tokens.push({ token, householdLabel: members[0].family || members[0].name, guestIds });
  }
  return { invitations, tokens };
}

export interface GuestViewData {
  eventTitle: string;
  date: string;
  time: string;
  venueName: string;
  versionNo: number;
  publishedAt?: string;
  guests: Array<{ name: string; table: string | null; tableId: string | null; directions: string | null; accessibleRoute: boolean; row?: string; chair?: number }>;
  /** Floor plan without any guest information: table names/positions, stage and entrance. */
  /** Chair Mode: `rows` are the blocks of chairs, and `tables` holds only this household's own chairs. */
  map: { rows?: Array<{ label: string; x: number; y: number; w: number }>; width: number; height: number; tables: Array<{ id: string; name: string; x: number; y: number }>; entrance: { x: number; y: number } | null; stage: { x: number; y: number; w: number; h: number } | null };
}

export type LookupResult = { ok: true; data: GuestViewData } | { ok: false; error: 'invalid' | 'expired' | 'revoked' | 'not_published' };

/** Pure lookup used by both the local demo and the cloud handler. Returns only what the guest needs. */
export function guestView(inv: Invitation | undefined, event: EventDoc | undefined, published: PlanVersion | undefined, now = new Date()): LookupResult {
  if (!inv || !event || inv.eventId !== event.id) return { ok: false, error: 'invalid' };
  if (inv.revokedAt) return { ok: false, error: 'revoked' };
  if (new Date(inv.expiresAt).getTime() < now.getTime()) return { ok: false, error: 'expired' };
  if (!published || published.state !== 'published' || published.eventId !== event.id) return { ok: false, error: 'not_published' };
  const input = published.input;
  const byId = new Map(input.guests.map((g) => [g.id, g]));
  const seats = seatsOf(input);
  const chairs = isChairMode(input) ? input.seating!.chairs! : null;
  const tById = new Map(seats.map((t) => [t.id, t]));
  return {
    ok: true,
    data: {
      eventTitle: event.title,
      date: event.date,
      time: event.time,
      venueName: event.venueName,
      versionNo: published.versionNo,
      publishedAt: published.publishedAt,
      map: chairs ? chairMapOf(input, inv.guestIds.map((id) => tById.get(published.assignment[id])).filter((t): t is Table => !!t)) : mapOf(input.tables, input.venue),
      guests: inv.guestIds
        .map((id) => byId.get(id))
        .filter((g): g is Guest => !!g && g.rsvp !== 'no')
        .map((g) => {
          const tid = published.assignment[g.id];
          const t = tid ? tById.get(tid) : undefined;
          return {
            name: g.name,
            table: t ? (chairs ? seatLabel(t.id, seats) : t.name) : null,
            tableId: t?.id ?? null,
            directions: t ? (chairs ? directionsToChair(t as Chair, chairs) : directionsTo(t, input.tables, input.venue)) : null,
            accessibleRoute: !!t && g.tags.includes('wheelchair'),
            ...(t && chairs ? { row: rowLabel(t.row), chair: t.col + 1 } : {}),
          };
        }),
    },
  };
}

function mapOf(tables: Table[], venue?: Venue): GuestViewData['map'] {
  const active = tables.filter((t) => t.active !== false);
  const pts = active.map((t) => ({ id: t.id, name: t.name, ...tableXY(t) }));
  const maxX = Math.max(400, ...pts.map((p) => p.x + 100));
  const maxY = Math.max(300, ...pts.map((p) => p.y + 120));
  const gate = venue?.features.find((f) => f.type === 'entrance');
  return {
    width: venue?.width ?? maxX,
    height: venue?.height ?? maxY,
    tables: pts,
    entrance: gate ? { x: gate.x, y: gate.y } : { x: maxX / 2, y: maxY },
    stage: venue?.stage ?? null,
  };
}

function chairMapOf(input: SolveInput, own: Table[]): GuestViewData['map'] {
  const l = input.seating!.chairs!;
  const { chairs } = chairGrid(l);
  const rows: NonNullable<GuestViewData['map']['rows']> = [];
  for (let r = 0; r < l.rows; r++)
    for (const s of sectionsOf(l)) {
      const a = chairs[r * l.perRow + s.start];
      const b = chairs[r * l.perRow + s.end];
      rows.push({ label: rowLabel(r), x: a.x! - 12, y: a.y!, w: b.x! - a.x! + 24 });
    }
  return { ...mapOf(own, input.venue), rows };
}

/** "Row C is 3 rows from the stage. Use aisle 1; your chair is 2 in from the aisle." */
export function directionsToChair(c: Chair, l: ChairLayout): string {
  const sections = sectionsOf(l).length;
  const fromLeft = c.col - c.secStart;
  const fromRight = c.secEnd - c.col;
  const left = fromLeft <= fromRight;
  const walkway = left ? (c.section === 0 ? 'the walkway on the left' : `aisle ${c.section} from the left`) : c.section === sections - 1 ? 'the walkway on the right' : `aisle ${c.section + 1} from the left`;
  const steps = Math.min(fromLeft, fromRight);
  const back = l.rows - c.row;
  return `From the main entrance, take ${walkway} towards the stage. Row ${rowLabel(c.row)} is the ${ordinal(back)} row you reach${c.row === 0 ? ', right in front of the stage' : ''}. Chair ${c.col + 1} is ${steps === 0 ? 'the first chair' : `${steps + 1} chairs`} in, on your ${left ? 'right' : 'left'}.`;
}
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

/** Plain-language walking directions from the main entrance. */
export function directionsTo(t: Table, tables: Table[], venue?: Venue): string {
  const maxRow = Math.max(0, ...tables.map((x) => x.row));
  const rowsFromEntrance = maxRow - t.row + 1;
  const { x } = tableXY(t);
  const gate = venue?.features.find((f) => f.type === 'entrance');
  const centre = gate?.x ?? (Math.max(...tables.map((q) => tableXY(q).x)) + Math.min(...tables.map((q) => tableXY(q).x))) / 2;
  const side = Math.abs(x - centre) < 40 ? 'in the centre' : x < centre ? 'on your left' : 'on your right';
  const stage = t.row === 0 ? ' It is in the front row, facing the stage.' : '';
  return `From the main entrance, walk towards the stage for about ${rowsFromEntrance} row${rowsFromEntrance === 1 ? '' : 's'}. ${t.name} is ${side}.${stage}`;
}
