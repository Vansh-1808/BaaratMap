/**
 * Planner operations with ownership, revision and publication rules.
 *
 * The SAME code runs:
 *   - in AWS Lambda (amplify/functions/plan-ops) against DynamoDB, with the identity taken from Cognito
 *     by AppSync — never from client-supplied fields;
 *   - in the browser demo against localStorage (single local owner).
 * Clients can never write a plan's status or report: versions are recomputed by the validator here.
 */
import type { Guest, SolveInput } from './types';
import { LIMITS, SOLVER_VERSION } from './types';
import { parseSolveInput } from './schema';
import { publishCheck, makeVersion, snapshotInput, type EventDoc, type PlanVersion, type VersionOrigin } from './plan';
import { createInvitations, guestView, hashToken, isTokenFormat, type GuestViewData, type Invitation } from './invite';

export interface Identity {
  sub: string;
  username?: string;
}

export type Owned<T> = T & { owner: string };
export type StoredEvent = Owned<EventDoc> & { createdAt: string; updatedAt: string };
export type StoredVersion = Owned<PlanVersion>;
export type StoredInvitation = Owned<Invitation> & { id: string };

export interface Repo {
  getEvent(id: string): Promise<StoredEvent | undefined>;
  /** Write the event. If expectedRevision is a number, the write must fail unless the stored revision equals it. */
  putEvent(e: StoredEvent, expectedRevision: number | null): Promise<void>;
  listEventsByOwner(owner: string): Promise<StoredEvent[]>;
  deleteEvent(id: string): Promise<void>;
  getVersion(id: string): Promise<StoredVersion | undefined>;
  putVersion(v: StoredVersion): Promise<void>;
  listVersions(eventId: string): Promise<StoredVersion[]>;
  putInvitations(list: StoredInvitation[]): Promise<void>;
  getInvitationByHash(hash: string): Promise<StoredInvitation | undefined>;
  listInvitations(eventId: string): Promise<StoredInvitation[]>;
}

export class OpError extends Error {
  constructor(
    public code: 'UNAUTHENTICATED' | 'FORBIDDEN' | 'NOT_FOUND' | 'CONFLICT' | 'INVALID' | 'TOO_LARGE' | 'NOT_PUBLISHABLE' | 'RATE_LIMITED',
    message: string,
    public details: string[] = [],
  ) {
    super(message);
  }
}

/** DynamoDB items are limited to 400 KB; keep headroom for attribute names/indexes. */
export const MAX_ITEM_BYTES = 380_000;
const bytes = (o: unknown) => new TextEncoder().encode(JSON.stringify(o)).length;

export const ownerValue = (id: Identity) => `${id.sub}::${id.username ?? id.sub}`;
const ownsIt = (id: Identity, owner: string) => owner.split('::')[0] === id.sub;

function requireIdentity(id: Identity | undefined | null): Identity {
  if (!id || !id.sub) throw new OpError('UNAUTHENTICATED', 'Sign in first.');
  return id;
}

async function ownedEvent(repo: Repo, id: Identity, eventId: string): Promise<StoredEvent> {
  const e = await repo.getEvent(eventId);
  // Same answer for "missing" and "someone else's": do not reveal that another owner's event exists.
  if (!e || !ownsIt(id, e.owner)) throw new OpError('NOT_FOUND', 'Event not found.');
  return e;
}

function checkInput(raw: unknown): SolveInput {
  const r = parseSolveInput(raw);
  if (!r.ok) throw new OpError('INVALID', 'The event data is invalid.', r.errors);
  return snapshotInput(r.value);
}

const META = (s: unknown, max = 120) => (typeof s === 'string' ? s.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, max) : '');

export interface Ops {
  createEvent(id: Identity | null, args: { id: string; title: string; venueName?: string; date?: string; time?: string; timezone?: string; input: unknown; synthetic?: boolean }): Promise<StoredEvent>;
  saveEvent(id: Identity | null, args: { eventId: string; expectedRevision: number; title?: string; venueName?: string; date?: string; time?: string; timezone?: string; input?: unknown }): Promise<StoredEvent>;
  listEvents(id: Identity | null): Promise<StoredEvent[]>;
  /** `olderVersions` counts stored versions left out because the response would be too large. */
  getEvent(id: Identity | null, eventId: string): Promise<{ event: StoredEvent; versions: StoredVersion[]; olderVersions?: number }>;
  deleteEvent(id: Identity | null, eventId: string): Promise<void>;
  saveVersion(id: Identity | null, args: { eventId: string; expectedRevision: number; assignment: unknown; origin: VersionOrigin; engine: PlanVersion['engine']; computeMs?: number; basedOnVersionId?: string; note?: string; previous?: Record<string, string> }): Promise<StoredVersion>;
  publishVersion(id: Identity | null, args: { eventId: string; versionId: string; expectedRevision: number }): Promise<{ event: StoredEvent; version: StoredVersion }>;
  rollback(id: Identity | null, args: { eventId: string; versionId: string; expectedRevision: number }): Promise<{ event: StoredEvent; version: StoredVersion }>;
  createInvitations(id: Identity | null, args: { eventId: string; days?: number }): Promise<Array<{ token: string; householdLabel: string; guestIds: string[] }>>;
  revokeInvitations(id: Identity | null, args: { eventId: string }): Promise<number>;
  guestLookup(token: string): Promise<{ ok: true; data: GuestViewData } | { ok: false; error: string }>;
}

/** A Lambda reply may not pass 6 MB (5 MB in AppSync) and quotes are escaped on the way, so keep well below. */
export const MAX_REPLY_BYTES = 3_000_000;
const ORIGINS: VersionOrigin[] = ['solve', 'repair', 'manual', 'rollback'];
const ENGINES: PlanVersion['engine'][] = ['aws-lambda', 'browser', 'manual'];

export function makeOps(repo: Repo, clock: () => Date = () => new Date(), opts: { maxReplyBytes?: number } = {}): Ops {
  const nowIso = () => clock().toISOString();
  return {
    async createEvent(rawId, args) {
      const id = requireIdentity(rawId);
      const input = checkInput(args.input);
      if (!/^[A-Za-z0-9_-]{6,64}$/.test(args.id)) throw new OpError('INVALID', 'Invalid event id.');
      if (await repo.getEvent(args.id)) throw new OpError('CONFLICT', 'An event with this id already exists.');
      const e: StoredEvent = {
        id: args.id,
        owner: ownerValue(id),
        title: META(args.title) || 'Untitled wedding',
        venueName: META(args.venueName),
        date: META(args.date, 10),
        time: META(args.time, 5),
        timezone: META(args.timezone, 64) || 'Asia/Kolkata',
        revision: 1,
        input,
        synthetic: !!args.synthetic,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
      if (bytes(e) > MAX_ITEM_BYTES) throw new OpError('TOO_LARGE', 'This event is too large to store as one record.');
      await repo.putEvent(e, null);
      return e;
    },

    async saveEvent(rawId, args) {
      const id = requireIdentity(rawId);
      const e = await ownedEvent(repo, id, args.eventId);
      if (e.revision !== args.expectedRevision) throw new OpError('CONFLICT', `The event changed (revision ${e.revision}) since you loaded it (revision ${args.expectedRevision}). Reload and try again.`);
      const next: StoredEvent = {
        ...e,
        title: args.title !== undefined ? META(args.title) || e.title : e.title,
        venueName: args.venueName !== undefined ? META(args.venueName) : e.venueName,
        date: args.date !== undefined ? META(args.date, 10) : e.date,
        time: args.time !== undefined ? META(args.time, 5) : e.time,
        timezone: args.timezone !== undefined ? META(args.timezone, 64) : e.timezone,
        input: args.input !== undefined ? checkInput(args.input) : e.input,
        revision: e.revision + 1,
        updatedAt: nowIso(),
      };
      if (bytes(next) > MAX_ITEM_BYTES) throw new OpError('TOO_LARGE', 'This event is too large to store as one record.');
      await repo.putEvent(next, e.revision);
      return next;
    },

    async listEvents(rawId) {
      const id = requireIdentity(rawId);
      return (await repo.listEventsByOwner(ownerValue(id))).filter((e) => ownsIt(id, e.owner));
    },

    async getEvent(rawId, eventId) {
      const id = requireIdentity(rawId);
      const event = await ownedEvent(repo, id, eventId);
      const all = (await repo.listVersions(eventId))
        .filter((v) => ownsIt(id, v.owner))
        .sort((a, b) => a.versionNo - b.versionNo)
        // the event record decides which version is live
        .map((v): StoredVersion => (v.id === event.publishedVersionId ? { ...v, state: 'published' } : v.state === 'published' ? { ...v, state: 'superseded' } : v));
      // newest versions first, always with the live one, until the reply is full
      let left = (opts.maxReplyBytes ?? Infinity) - bytes(event);
      const keep = new Set<string>();
      const live = all.find((v) => v.state === 'published');
      for (const v of [...(live ? [live] : []), ...all.filter((x) => x !== live).reverse()]) {
        left -= bytes(v);
        if (left < 0 && keep.size >= 2) break;
        keep.add(v.id);
      }
      return { event, versions: all.filter((v) => keep.has(v.id)), olderVersions: all.length - keep.size };
    },

    async deleteEvent(rawId, eventId) {
      const id = requireIdentity(rawId);
      await ownedEvent(repo, id, eventId);
      await repo.deleteEvent(eventId); // adapter also deletes versions and invitations
    },

    async saveVersion(rawId, args) {
      const id = requireIdentity(rawId);
      const e = await ownedEvent(repo, id, args.eventId);
      if (e.revision !== args.expectedRevision) throw new OpError('CONFLICT', 'The guest list, venue or rules changed while the plan was being computed. Re-run the solver.');
      if (!args.assignment || typeof args.assignment !== 'object' || Array.isArray(args.assignment)) throw new OpError('INVALID', 'assignment must be an object of guestId → tableId.');
      const assignment: Record<string, string> = {};
      for (const [k, v] of Object.entries(args.assignment as Record<string, unknown>)) {
        if (typeof v !== 'string' || k.length > 64 || v.length > 64) throw new OpError('INVALID', 'assignment entries must be short strings.');
        assignment[k] = v;
      }
      if (!ORIGINS.includes(args.origin) || !ENGINES.includes(args.engine)) throw new OpError('INVALID', 'Unknown plan origin or engine.');
      if (args.previous !== undefined && (!args.previous || typeof args.previous !== 'object' || Object.values(args.previous).some((v) => typeof v !== 'string'))) throw new OpError('INVALID', 'previous must be an object of guestId → seatId.');
      const existing = await repo.listVersions(e.id);
      const versionNo = existing.reduce((mx, v) => Math.max(mx, v.versionNo), 0) + 1;
      const basedOn = args.basedOnVersionId && existing.some((v) => v.id === args.basedOnVersionId) ? args.basedOnVersionId : undefined;
      const v = makeVersion({
        event: e,
        assignment,
        versionNo,
        origin: args.origin,
        engine: args.engine,
        solverVersion: SOLVER_VERSION,
        computeMs: typeof args.computeMs === 'number' ? Math.round(args.computeMs) : undefined,
        basedOnVersionId: basedOn,
        note: META(args.note, 300),
        now: clock(),
        previous: args.previous,
      });
      const stored: StoredVersion = { ...v, owner: ownerValue(id) };
      if (bytes(stored) > MAX_ITEM_BYTES) throw new OpError('TOO_LARGE', 'This plan is too large to store as one record.');
      await repo.putVersion(stored);
      return stored;
    },

    async publishVersion(rawId, args) {
      const id = requireIdentity(rawId);
      const e = await ownedEvent(repo, id, args.eventId);
      if (e.revision !== args.expectedRevision) throw new OpError('CONFLICT', 'The event changed since you loaded it. Reload and try again.');
      const v = await repo.getVersion(args.versionId);
      if (!v || v.eventId !== e.id || !ownsIt(id, v.owner)) throw new OpError('NOT_FOUND', 'Plan version not found.');
      const chk = publishCheck(e, v); // independent revalidation of the stored assignment
      if (!chk.ok) throw new OpError('NOT_PUBLISHABLE', 'This plan cannot be published.', chk.reasons);
      const at = nowIso();
      const published: StoredVersion = { ...v, report: chk.report, status: chk.report.status, state: 'published', publishedAt: at };
      await repo.putVersion(published);
      const next: StoredEvent = { ...e, publishedVersionId: v.id, revision: e.revision + 1, updatedAt: at };
      // The event record decides what guests see. If someone else changed it first, nothing is published.
      try {
        await repo.putEvent(next, e.revision);
      } catch (err) {
        await repo.putVersion(v);
        throw err;
      }
      const old = e.publishedVersionId && e.publishedVersionId !== v.id ? await repo.getVersion(e.publishedVersionId) : undefined;
      if (old) await repo.putVersion({ ...old, state: 'superseded' });
      return { event: next, version: published };
    },

    async rollback(rawId, args) {
      const id = requireIdentity(rawId);
      const e = await ownedEvent(repo, id, args.eventId);
      if (e.revision !== args.expectedRevision) throw new OpError('CONFLICT', 'The event changed since you loaded it. Reload and try again.');
      const old = await repo.getVersion(args.versionId);
      if (!old || old.eventId !== e.id || !ownsIt(id, old.owner)) throw new OpError('NOT_FOUND', 'Plan version not found.');
      // History is never rewritten: restore the old input as a new revision and copy the plan into a NEW draft version.
      const restored: StoredEvent = { ...e, input: snapshotInput(old.input), revision: e.revision + 1, updatedAt: nowIso() };
      await repo.putEvent(restored, e.revision);
      const existing = await repo.listVersions(e.id);
      const versionNo = existing.reduce((mx, x) => Math.max(mx, x.versionNo), 0) + 1;
      const v = makeVersion({ event: restored, assignment: old.assignment, versionNo, origin: 'rollback', engine: old.engine, solverVersion: old.solverVersion, basedOnVersionId: old.id, note: `Rollback to version ${old.versionNo}`, now: clock() });
      const stored: StoredVersion = { ...v, owner: ownerValue(id) };
      await repo.putVersion(stored);
      return { event: restored, version: stored };
    },

    async createInvitations(rawId, args) {
      const id = requireIdentity(rawId);
      const e = await ownedEvent(repo, id, args.eventId);
      if (!e.publishedVersionId) throw new OpError('NOT_PUBLISHABLE', 'Publish a plan before creating guest links.');
      const days = Math.max(1, Math.min(90, Math.round(args.days ?? 30)));
      const old = (await repo.listInvitations(e.id)).filter((inv) => !inv.revokedAt);
      const guests: Guest[] = e.input.guests;
      const { invitations, tokens } = await createInvitations(e, guests, days, clock());
      await repo.putInvitations(invitations.map((inv) => ({ ...inv, id: inv.tokenHash.slice(0, 32), owner: ownerValue(id) })));
      // Old links are revoked only after the new set is stored, so a failure never leaves guests without a link.
      await repo.putInvitations(old.map((inv) => ({ ...inv, revokedAt: nowIso() })));
      return tokens;
    },

    async revokeInvitations(rawId, args) {
      const id = requireIdentity(rawId);
      const e = await ownedEvent(repo, id, args.eventId);
      const open = (await repo.listInvitations(e.id)).filter((inv) => !inv.revokedAt);
      await repo.putInvitations(open.map((inv) => ({ ...inv, revokedAt: nowIso() })));
      return open.length;
    },

    async guestLookup(token) {
      // Same error for malformed / unknown tokens; nothing that helps enumeration.
      if (typeof token !== 'string' || !isTokenFormat(token)) return { ok: false, error: 'invalid' };
      const inv = await repo.getInvitationByHash(await hashToken(token));
      if (!inv) return { ok: false, error: 'invalid' };
      const e = await repo.getEvent(inv.eventId);
      const pub = e?.publishedVersionId ? await repo.getVersion(e.publishedVersionId) : undefined;
      return guestView(inv, e, pub, clock());
    },
  };
}

/** Simple in-memory repo (tests + building block for the localStorage repo). */
export class MemoryRepo implements Repo {
  events = new Map<string, StoredEvent>();
  versions = new Map<string, StoredVersion>();
  invitations = new Map<string, StoredInvitation>();
  async getEvent(id: string) {
    return clone(this.events.get(id));
  }
  async putEvent(e: StoredEvent, expectedRevision: number | null) {
    const cur = this.events.get(e.id);
    if (expectedRevision === null && cur) throw new OpError('CONFLICT', 'Event already exists.');
    if (expectedRevision !== null && (!cur || cur.revision !== expectedRevision)) throw new OpError('CONFLICT', 'The event changed concurrently. Reload and try again.');
    this.events.set(e.id, clone(e)!);
  }
  async listEventsByOwner(owner: string) {
    return [...this.events.values()].filter((e) => e.owner === owner).map((e) => clone(e)!);
  }
  async deleteEvent(id: string) {
    this.events.delete(id);
    for (const [k, v] of this.versions) if (v.eventId === id) this.versions.delete(k);
    for (const [k, v] of this.invitations) if (v.eventId === id) this.invitations.delete(k);
  }
  async getVersion(id: string) {
    return clone(this.versions.get(id));
  }
  async putVersion(v: StoredVersion) {
    this.versions.set(v.id, clone(v)!);
  }
  async listVersions(eventId: string) {
    return [...this.versions.values()].filter((v) => v.eventId === eventId).map((v) => clone(v)!);
  }
  async putInvitations(list: StoredInvitation[]) {
    for (const i of list) this.invitations.set(i.tokenHash, clone(i)!);
  }
  async getInvitationByHash(hash: string) {
    return clone(this.invitations.get(hash));
  }
  async listInvitations(eventId: string) {
    return [...this.invitations.values()].filter((i) => i.eventId === eventId).map((i) => clone(i)!);
  }
}
const clone = <T,>(x: T): T => (x === undefined ? x : JSON.parse(JSON.stringify(x)));

export { LIMITS };
