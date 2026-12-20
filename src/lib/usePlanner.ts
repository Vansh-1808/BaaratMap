import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SolveInput, SolveResult } from '../../shared/types';
import type { StoredEvent, StoredVersion } from '../../shared/ops';
import { inputHash } from '../../shared/hash';
import { snapshotInput, type VersionOrigin } from '../../shared/plan';
import type { PlannerBackend } from './backend';
import { runSolve } from './solverClient';
import { STORAGE_FULL } from './localRepo';

export interface Toast {
  id: number;
  kind: 'info' | 'success' | 'error';
  text: string;
  details?: string[];
}

export interface LastRun {
  engine: 'aws-lambda' | 'browser';
  computeMs: number;
  roundTripMs: number;
  correlationId?: string;
  note?: string;
  status: string;
  versionId: string;
  at: string;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const errDetails = (e: unknown) => ((e as { details?: string[] })?.details ?? []) as string[];

export function usePlanner(backend: PlannerBackend) {
  const [events, setEvents] = useState<Awaited<ReturnType<PlannerBackend['listEvents']>>>([]);
  const [event, setEventState] = useState<StoredEvent | null>(null);
  const [versions, setVersions] = useState<StoredVersion[]>([]);
  const [olderVersions, setOlderVersions] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [lastRun, setLastRun] = useState<LastRun | null>(null);
  const [saving, setSaving] = useState(false);

  const eventRef = useRef<StoredEvent | null>(null);
  const savedRevision = useRef(0);
  const savedHash = useRef('');
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveChain = useRef<Promise<void>>(Promise.resolve());
  const busyRef = useRef<string | null>(null);

  const setEvent = (e: StoredEvent | null) => {
    eventRef.current = e;
    setEventState(e);
  };

  const toast = useCallback((kind: Toast['kind'], text: string, details?: string[]) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, kind, text, details }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 9000 : 3500);
  }, []);

  const refreshList = useCallback(async () => {
    try {
      setEvents(await backend.listEvents());
    } catch (e) {
      toast('error', `Could not load events: ${errText(e)}`);
    }
  }, [backend, toast]);

  useEffect(() => {
    void refreshList();
  }, [refreshList]);

  useEffect(() => {
    const full = () => toast('error', 'This browser is out of storage space, so your latest changes are only in this tab. Download the CSV roster, then delete an old wedding or sign in.');
    window.addEventListener(STORAGE_FULL, full);
    return () => window.removeEventListener(STORAGE_FULL, full);
  }, [toast]);

  const open = useCallback(
    async (eventId: string): Promise<boolean> => {
      const got = await backend.getEvent(eventId).catch((err) => {
        toast('error', `Could not open this wedding: ${errText(err)}`, errDetails(err));
        return null;
      });
      if (!got) return false;
      const { event: e, versions: v } = got;
      setOlderVersions(got.olderVersions ?? 0);
      setEvent(e);
      savedRevision.current = e.revision;
      savedHash.current = inputHash(snapshotInput(e.input));
      setVersions(v);
      setLastRun(null);
      return true;
    },
    [backend, toast],
  );

  /** Persist pending edits now (serialised; revision-checked). */
  const flush = useCallback(async (): Promise<StoredEvent | null> => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    const run = async () => {
      const cur = eventRef.current;
      if (!cur) return;
      const h = inputHash(snapshotInput(cur.input));
      if (h === savedHash.current && cur.title === undefined) return;
      if (h === savedHash.current) return;
      setSaving(true);
      try {
        const saved = await backend.saveEvent({ eventId: cur.id, expectedRevision: savedRevision.current, input: cur.input });
        savedRevision.current = saved.revision;
        savedHash.current = h;
        // keep any newer local edits made while saving
        const now = eventRef.current;
        if (now && now.id === saved.id) setEvent({ ...saved, input: now.input });
      } catch (e) {
        toast('error', `Save failed: ${errText(e)}`, errDetails(e));
        if (/changed/i.test(errText(e))) await open(cur.id);
        throw e;
      } finally {
        setSaving(false);
      }
    };
    saveChain.current = saveChain.current.then(run, run);
    await saveChain.current;
    return eventRef.current;
  }, [backend, open, toast]);

  /** Edit guests / tables / venue / rules / settings. Every edit makes computed plans stale. */
  const updateInput = useCallback(
    (fn: (input: SolveInput) => SolveInput) => {
      const cur = eventRef.current;
      if (!cur) return;
      const next = fn(JSON.parse(JSON.stringify(cur.input)) as SolveInput);
      setEvent({ ...cur, input: next });
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        void flush().catch(() => {});
      }, 700);
    },
    [flush],
  );

  const withBusy = useCallback(async <T,>(label: string, fn: () => Promise<T>): Promise<T | undefined> => {
    if (busyRef.current) {
      toast('info', `Please wait — ${busyRef.current} is still running.`);
      return undefined;
    }
    busyRef.current = label;
    setBusy(label);
    try {
      return await fn();
    } catch (e) {
      toast('error', errText(e), errDetails(e));
      return undefined;
    } finally {
      busyRef.current = null;
      setBusy(null);
    }
  }, [toast]);

  const currentHash = useMemo(() => (event ? inputHash(snapshotInput(event.input)) : ''), [event]);
  const published = versions.find((v) => v.state === 'published');
  const latest = versions.length ? versions[versions.length - 1] : undefined;

  const saveVersionFrom = useCallback(
    async (assignment: Record<string, string>, origin: VersionOrigin, meta: { engine: StoredVersion['engine']; computeMs?: number; basedOnVersionId?: string; note?: string; previous?: Record<string, string> }) => {
      const ev = await flush();
      if (!ev) throw new Error('No event open');
      const v = await backend.saveVersion({ eventId: ev.id, expectedRevision: savedRevision.current, assignment, origin, ...meta });
      setVersions((vs) => [...vs, v]);
      return v;
    },
    [backend, flush],
  );

  /** Generate a plan. Results computed for an input that changed meanwhile are discarded. */
  const solveNow = useCallback(
    (opts: { useCloud: boolean }) =>
      withBusy('Solving', async () => {
        const ev = await flush();
        if (!ev) return;
        const startHash = inputHash(snapshotInput(ev.input));
        const run = await runSolve(snapshotInput(ev.input), opts.useCloud);
        const nowEv = eventRef.current;
        if (!nowEv || inputHash(snapshotInput(nowEv.input)) !== startHash) {
          toast('info', 'The guest list or venue changed while solving, so that result was discarded. Solve again.');
          return;
        }
        const v = await saveVersionFrom(run.result.assignment, 'solve', { engine: run.engine, computeMs: run.result.meta.computeMs });
        setLastRun({
          engine: run.engine,
          computeMs: run.result.meta.computeMs,
          roundTripMs: run.roundTripMs,
          correlationId: run.result.meta.correlationId,
          note: run.note,
          status: v.status,
          versionId: v.id,
          at: new Date().toISOString(),
        });
        if (run.note) toast('info', run.note);
        else toast('success', `Version ${v.versionNo}: ${v.report.metrics.assigned}/${v.report.metrics.attending} seated (${run.engine === 'aws-lambda' ? 'AWS Lambda' : 'browser'}, ${run.result.meta.computeMs} ms).`);
        return { version: v, result: run.result as SolveResult };
      }),
    [flush, saveVersionFrom, toast, withBusy],
  );

  const publish = useCallback(
    (versionId: string) =>
      withBusy('Publishing', async () => {
        const ev = await flush();
        if (!ev) return;
        const { event: e2, version } = await backend.publishVersion({ eventId: ev.id, versionId, expectedRevision: savedRevision.current });
        savedRevision.current = e2.revision;
        setEvent({ ...e2, input: eventRef.current?.input ?? e2.input });
        setVersions((vs) => vs.map((v) => (v.id === version.id ? version : v.state === 'published' ? { ...v, state: 'superseded' } : v)));
        toast('success', `Version ${version.versionNo} is now published. Guest links show this plan.`);
        void refreshList();
        return version;
      }),
    [backend, flush, refreshList, toast, withBusy],
  );

  const rollback = useCallback(
    (versionId: string) =>
      withBusy('Rolling back', async () => {
        const ev = await flush();
        if (!ev) return;
        const { event: e2, version } = await backend.rollback({ eventId: ev.id, versionId, expectedRevision: savedRevision.current });
        savedRevision.current = e2.revision;
        savedHash.current = inputHash(snapshotInput(e2.input));
        setEvent(e2);
        setVersions((vs) => [...vs, version]);
        toast('success', `Restored as new draft version ${version.versionNo}. Publish it to make it live.`);
        return version;
      }),
    [backend, flush, toast, withBusy],
  );

  const createEvent = useCallback(
    (args: Parameters<PlannerBackend['createEvent']>[0]) =>
      withBusy('Creating event', async () => {
        const e = await backend.createEvent(args);
        await refreshList();
        await open(e.id);
        return e;
      }),
    [backend, open, refreshList, withBusy],
  );

  const deleteEvent = useCallback(
    (id: string) =>
      withBusy('Deleting', async () => {
        await backend.deleteEvent(id);
        if (eventRef.current?.id === id) {
          setEvent(null);
          setVersions([]);
        }
        await refreshList();
        toast('success', 'Event and all its versions and guest links were deleted.');
      }),
    [backend, refreshList, toast, withBusy],
  );

  const close = useCallback(() => {
    setEvent(null);
    setVersions([]);
    setLastRun(null);
  }, []);

  return {
    backend,
    events,
    event,
    versions,
    olderVersions,
    latest,
    published,
    currentHash,
    busy,
    saving,
    toasts,
    lastRun,
    toast,
    open,
    close,
    flush,
    updateInput,
    solveNow,
    publish,
    rollback,
    createEvent,
    deleteEvent,
    saveVersionFrom,
    withBusy,
    refreshList,
    dismissToast: (id: number) => setToasts((t) => t.filter((x) => x.id !== id)),
    revision: () => savedRevision.current,
    setTitleMeta: async (patch: { title?: string; venueName?: string; date?: string; time?: string; timezone?: string }) => {
      const ev = await flush();
      if (!ev) return;
      const saved = await backend.saveEvent({ eventId: ev.id, expectedRevision: savedRevision.current, ...patch });
      savedRevision.current = saved.revision;
      setEvent({ ...saved, input: eventRef.current?.input ?? saved.input });
      void refreshList();
    },
  };
}

export type Planner = ReturnType<typeof usePlanner>;
