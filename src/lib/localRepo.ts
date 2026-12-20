/**
 * Browser repository for the local demo. It uses the exact same ops core as the Lambda.
 * Privacy: only synthetic (sample) events are written to localStorage unless the planner
 * explicitly opts in; everything else lives in memory and disappears on reload.
 */
import { MemoryRepo, type StoredEvent, type StoredInvitation, type StoredVersion } from '../../shared/ops';

const KEY = 'shaadi-seating-solver:v2';
const OPT_IN = 'shaadi-seating-solver:persist-real-data';

export const persistOptIn = {
  get: () => {
    try {
      return localStorage.getItem(OPT_IN) === '1';
    } catch {
      return false;
    }
  },
  set: (v: boolean) => {
    try {
      if (v) localStorage.setItem(OPT_IN, '1');
      else localStorage.removeItem(OPT_IN);
    } catch {
      /* storage unavailable */
    }
  },
};

export class LocalRepo extends MemoryRepo {
  constructor() {
    super();
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const d = JSON.parse(raw) as { events: StoredEvent[]; versions: StoredVersion[]; invitations: StoredInvitation[] };
        for (const e of d.events ?? []) this.events.set(e.id, e);
        for (const v of d.versions ?? []) this.versions.set(v.id, v);
        for (const i of d.invitations ?? []) this.invitations.set(i.tokenHash, i);
      }
    } catch {
      /* corrupt or unavailable storage: start empty */
    }
  }
  /** Write the weddings we may keep. Returns false when the browser refused (private mode, full). */
  persist(): boolean {
    try {
      const keep = new Set([...this.events.values()].filter((e) => e.synthetic || persistOptIn.get()).map((e) => e.id));
      localStorage.setItem(
        KEY,
        JSON.stringify({
          events: [...this.events.values()].filter((e) => keep.has(e.id)),
          versions: [...this.versions.values()].filter((v) => keep.has(v.eventId)),
          invitations: [...this.invitations.values()].filter((i) => keep.has(i.eventId)),
        }),
      );
      return true;
    } catch {
      return false; // quota or private mode: keep working in memory
    }
  }
  async putEvent(e: StoredEvent, r: number | null) {
    await super.putEvent(e, r);
    this.persist();
  }
  async deleteEvent(id: string) {
    await super.deleteEvent(id);
    this.persist();
  }
  async putVersion(v: StoredVersion) {
    await super.putVersion(v);
    this.persist();
  }
  async putInvitation(i: StoredInvitation) {
    await super.putInvitation(i);
    this.persist();
  }
}

export function clearLocalData() {
  try {
    localStorage.removeItem(KEY);
    localStorage.removeItem(OPT_IN);
    localStorage.removeItem('shaadi-seating-solver:v1'); // v1 app state
  } catch {
    /* ignore */
  }
}
