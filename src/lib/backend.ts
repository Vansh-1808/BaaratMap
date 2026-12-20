/** One interface for the planner UI: local demo (browser) or AWS (Cognito + AppSync + Lambda). */
import { makeOps, type Identity, type Ops, type StoredEvent, type StoredVersion } from '../../shared/ops';
import type { GuestViewData } from '../../shared/invite';
import { LocalRepo, persistOptIn } from './localRepo';
import { cloudConfigured, cloudGuestLookup, plannerCall } from './cloud';

export type BackendMode = 'local' | 'cloud';
export interface PlannerBackend {
  mode: BackendMode;
  listEvents(): Promise<Array<Pick<StoredEvent, 'id' | 'title' | 'date' | 'revision' | 'publishedVersionId' | 'updatedAt' | 'synthetic'>>>;
  getEvent(eventId: string): Promise<{ event: StoredEvent; versions: StoredVersion[] }>;
  createEvent(args: Parameters<Ops['createEvent']>[1]): Promise<StoredEvent>;
  saveEvent(args: Parameters<Ops['saveEvent']>[1]): Promise<StoredEvent>;
  deleteEvent(eventId: string): Promise<void>;
  saveVersion(args: Parameters<Ops['saveVersion']>[1]): Promise<StoredVersion>;
  publishVersion(args: Parameters<Ops['publishVersion']>[1]): Promise<{ event: StoredEvent; version: StoredVersion }>;
  rollback(args: Parameters<Ops['rollback']>[1]): Promise<{ event: StoredEvent; version: StoredVersion }>;
  createInvitations(args: Parameters<Ops['createInvitations']>[1]): Promise<Array<{ token: string; householdLabel: string; guestIds: string[] }>>;
  revokeInvitations(args: Parameters<Ops['revokeInvitations']>[1]): Promise<number>;
  guestLookup(token: string): Promise<{ ok: true; data: GuestViewData } | { ok: false; error: string }>;
}

const LOCAL_ID: Identity = { sub: 'local-demo', username: 'local' };
let localOps: Ops | null = null;
let localRepo: LocalRepo | null = null;
const lops = () => (localOps ??= makeOps((localRepo ??= new LocalRepo())));

/** Keep (or stop keeping) the planner's own weddings in this browser, effective immediately. */
export function keepOwnWeddings(keep: boolean): boolean {
  persistOptIn.set(keep);
  lops();
  return localRepo!.persist() && persistOptIn.get() === keep;
}

export const localBackend: PlannerBackend = {
  mode: 'local',
  listEvents: async () => lops().listEvents(LOCAL_ID),
  getEvent: (id) => lops().getEvent(LOCAL_ID, id),
  createEvent: (a) => lops().createEvent(LOCAL_ID, a),
  saveEvent: (a) => lops().saveEvent(LOCAL_ID, a),
  deleteEvent: (id) => lops().deleteEvent(LOCAL_ID, id),
  saveVersion: (a) => lops().saveVersion(LOCAL_ID, a),
  publishVersion: (a) => lops().publishVersion(LOCAL_ID, a),
  rollback: (a) => lops().rollback(LOCAL_ID, a),
  createInvitations: (a) => lops().createInvitations(LOCAL_ID, a),
  revokeInvitations: (a) => lops().revokeInvitations(LOCAL_ID, a),
  guestLookup: (t) => lops().guestLookup(t),
};

/**
 * Open a guest link. Links made without signing in exist only in this browser, so look here first;
 * the hosted site also has AWS configured, and AWS has never heard of those links.
 */
export async function lookupInvitation(
  token: string,
  local: Pick<PlannerBackend, 'guestLookup'> = localBackend,
  cloud: Pick<PlannerBackend, 'guestLookup'> | null = cloudConfigured ? cloudBackend : null,
) {
  const here = await local.guestLookup(token);
  return here.ok || here.error !== 'invalid' || !cloud ? here : cloud.guestLookup(token);
}

export const cloudBackend: PlannerBackend = {
  mode: 'cloud',
  listEvents: () => plannerCall('listEvents', {}, false),
  getEvent: (eventId) => plannerCall('getEvent', { eventId }, false),
  createEvent: (a) => plannerCall('createEvent', a, true),
  saveEvent: (a) => plannerCall('saveEvent', a, true),
  deleteEvent: async (eventId) => {
    await plannerCall('deleteEvent', { eventId }, true);
  },
  saveVersion: (a) => plannerCall('saveVersion', a, true),
  publishVersion: (a) => plannerCall('publishVersion', a, true),
  rollback: (a) => plannerCall('rollback', a, true),
  createInvitations: (a) => plannerCall('createInvitations', a, true),
  revokeInvitations: async (a) => (await plannerCall<{ revoked: number }>('revokeInvitations', a, true)).revoked,
  guestLookup: async (t) => (await cloudGuestLookup(t)) as never,
};
