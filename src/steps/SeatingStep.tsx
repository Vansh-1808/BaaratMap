import { useMemo, useState } from 'react';
import type { Planner } from '../lib/usePlanner';
import type { Guest, SolveResult } from '../../shared/types';
import { isStale, type PlanVersion } from '../../shared/plan';
import { seatUnitsOf } from '../../shared/units';
import { validateAssignment } from '../../shared/validate';
import { applyFix, buildConflictCards, type ConflictCard, type Fix, type FixSimulation } from '../../shared/conflicts';
import { FloorPlan, ZoneLegend, type TableBadge } from '../components/FloorPlan';
import { MetricsGrid, Modal, StatusPill } from '../components/common';
import { runSimulateFix } from '../lib/solverClient';

export const asResult = (v: PlanVersion): SolveResult =>
  ({ status: v.status, assignment: v.assignment, unseated: v.report.unseated.map((u) => u.guestId), report: v.report, moved: [], score: 0 }) as unknown as SolveResult;

export function occupancyOf(v: PlanVersion | undefined, guests: Guest[], wheelchairSeats: number, tables: { id: string; capacity: number }[]) {
  const m = new Map<string, TableBadge>();
  for (const t of tables) m.set(t.id, { used: 0, cap: t.capacity });
  if (!v) return m;
  const byId = new Map(guests.map((g) => [g.id, g]));
  for (const [gid, tid] of Object.entries(v.assignment)) {
    const g = byId.get(gid);
    const b = m.get(tid);
    if (g && b) b.used += seatUnitsOf(g, { wheelchairSeats });
  }
  return m;
}

export function SeatingStep({ P, next, useCloud }: { P: Planner; next: () => void; useCloud: boolean }) {
  const input = P.event!.input;
  const v = P.latest;
  const stale = isStale(P.event!, v);
  const [sel, setSel] = useState<string | null>(null);
  const [find, setFind] = useState('');
  const [fixFor, setFixFor] = useState<{ card: ConflictCard; fix: Fix } | null>(null);
  const byId = useMemo(() => new Map(input.guests.map((g) => [g.id, g])), [input.guests]);
  const occ = useMemo(() => occupancyOf(v, input.guests, input.settings.wheelchairSeats, input.tables), [v, input]);
  const cards = useMemo(() => (v && !stale ? buildConflictCards(input, asResult(v)) : []), [v, stale, input]);

  const found = useMemo(() => {
    const q = find.trim().toLowerCase();
    if (!q || !v) return new Set<string>();
    const s = new Set<string>();
    for (const [gid, tid] of Object.entries(v.assignment)) {
      const g = byId.get(gid);
      if (g && `${g.name} ${g.family}`.toLowerCase().includes(q)) s.add(tid);
    }
    return s;
  }, [find, v, byId]);

  return (
    <section className="step" aria-labelledby="h-seating">
      <div className="step-head">
        <div>
          <h1 id="h-seating">4 · Seating</h1>
          <p className="muted">Generate a plan, then review it. Every plan is checked by an <b>independent validator</b> (not the optimizer) before it can be published.</p>
        </div>
        <div className="row">
          <button type="button" className="primary big" disabled={!!P.busy || !input.guests.length} onClick={() => P.solveNow({ useCloud })}>
            {v ? '↻ Re-generate plan' : '✨ Generate seating plan'}
          </button>
          <button type="button" onClick={next} disabled={!v}>Continue to publish →</button>
        </div>
      </div>

      {P.lastRun && (
        <p className="run-info" aria-live="polite">
          Solved by <b>{P.lastRun.engine === 'aws-lambda' ? 'AWS Lambda' : 'this browser'}</b> · compute {P.lastRun.computeMs} ms · end-to-end {P.lastRun.roundTripMs} ms
          {P.lastRun.correlationId ? ` · request ${P.lastRun.correlationId}` : ''}
          {P.lastRun.note ? ` · ${P.lastRun.note}` : ''}
        </p>
      )}

      {!v && <div className="empty">No plan yet. Click <b>Generate seating plan</b>. With 400+ guests this takes well under a second in the browser.</div>}

      {v && (
        <>
          <div className="status-row">
            <StatusPill status={v.status} stale={stale} />
            <span>Version {v.versionNo} · {new Date(v.createdAt).toLocaleString()} · {v.engine === 'aws-lambda' ? 'AWS Lambda' : v.engine === 'manual' ? 'manual edit' : 'browser'}{v.computeMs !== undefined ? ` · ${v.computeMs} ms` : ''}</span>
          </div>
          {stale && (
            <div className="callout warn" role="alert">
              <b>This plan is out of date.</b> Guests, RSVPs, venue, rules or settings changed after it was generated. It cannot be published — re-generate it.
            </div>
          )}
          <MetricsGrid m={v.report.metrics} />

          {cards.length > 0 && (
            <div className="conflicts" aria-label="Problems and suggested fixes">
              {cards.map((c) => (
                <article key={c.id} className={`card conflict ${c.severity}`}>
                  <h3>{c.severity === 'blocker' ? '⛔' : '⚠'} {c.title}</h3>
                  <p>{c.cause}</p>
                  {c.guests.length > 0 && <p className="small muted">Affects: {c.guests.slice(0, 8).map((g) => byId.get(g)?.name ?? g).join(', ')}{c.guests.length > 8 ? ` +${c.guests.length - 8}` : ''}</p>}
                  <div className="row wrap">
                    {c.fixes.map((f) => (
                      <button key={f.id} type="button" onClick={() => setFixFor({ card: c, fix: f })} disabled={!!P.busy}>
                        Preview: {f.label}
                      </button>
                    ))}
                    {!c.fixes.length && <span className="small muted">Edit the rules or venue to resolve this.</span>}
                  </div>
                </article>
              ))}
            </div>
          )}

          <div className="seating-layout">
            <div className="map-col">
              <div className="toolbar">
                <label className="inline grow">
                  <span className="sr-only">Find a guest on the map</span>
                  <input type="search" placeholder="Find a guest or family on the map…" value={find} onChange={(e) => setFind(e.target.value)} />
                </label>
                {find && <span className="small">{found.size} table(s)</span>}
              </div>
              <FloorPlan tables={input.tables} venue={input.venue} mode="view" selected={sel} onSelect={setSel} occupancy={occ} highlight={found} highlightLabel="matches your search" ariaLabel="Seating plan map" />
              <ZoneLegend />
            </div>
            <TableDrawer P={P} v={v} tableId={sel} stale={stale} onClose={() => setSel(null)} />
          </div>

          <details className="card">
            <summary>All notes ({v.report.soft.length + v.report.unseated.length + v.report.venue.length + v.report.warnings.length})</summary>
            {v.report.unseated.length > 0 && (
              <>
                <h3>Unseated guests</h3>
                <ul>
                  {v.report.unseated.map((u) => (
                    <li key={u.guestId}>
                      <b>{byId.get(u.guestId)?.name}</b>: {u.reason} {u.proven ? <span className="pill bad">proven</span> : <span className="pill warn">heuristic</span>}
                    </li>
                  ))}
                </ul>
              </>
            )}
            <h3>Preferences not met</h3>
            <ul>{v.report.soft.map((s, k) => <li key={k}>{s.message}</li>)}</ul>
            <h3>Venue notes</h3>
            <ul>{v.report.venue.map((s, k) => <li key={k}>{s.message}</li>)}</ul>
            {v.report.warnings.length > 0 && (
              <>
                <h3>Warnings</h3>
                <ul>{v.report.warnings.map((s, k) => <li key={k}>{s.message}</li>)}</ul>
              </>
            )}
          </details>
        </>
      )}

      {fixFor && v && <FixPreview P={P} v={v} card={fixFor.card} fix={fixFor.fix} onClose={() => setFixFor(null)} />}
    </section>
  );
}

function FixPreview({ P, v, card, fix, onClose }: { P: Planner; v: PlanVersion; card: ConflictCard; fix: Fix; onClose: () => void }) {
  const [sim, setSim] = useState<FixSimulation | null>(null);
  const [err, setErr] = useState('');
  const [checked, setChecked] = useState(false);
  const [running, setRunning] = useState(false);
  const run = async () => {
    setRunning(true);
    setErr('');
    try {
      setSim(await runSimulateFix(P.event!.input, asResult(v), fix.patch));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setRunning(false);
    }
  };
  return (
    <Modal title={`Fix: ${fix.label}`} onClose={onClose}>
      <p className="small muted">{card.title} — {card.cause}</p>
      {fix.venueCheck && (
        <div className="callout warn">
          <b>Needs an on-site check.</b> {fix.venueCheck}
        </div>
      )}
      {!sim && (
        <button type="button" className="primary" disabled={running} onClick={run}>
          {running ? 'Simulating…' : 'Simulate this fix'}
        </button>
      )}
      {err && <p className="bad-text">{err}</p>}
      {sim && (
        <>
          <p>
            Simulated with the real solver and checked by the independent validator: seated <b>{sim.before.seated}</b> → <b>{sim.after.seated}</b> of {sim.after.attending}. Result: <StatusPill status={sim.result.status} />
          </p>
          {!sim.verified && <p className="bad-text">The simulated plan did not pass validation — this fix is not offered.</p>}
          {sim.verified && sim.after.seated <= sim.before.seated && <p className="warn-text">This fix does not seat anyone extra.</p>}
          {fix.venueCheck && (
            <label className="check">
              <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} /> I confirm the on-site check was done.
            </label>
          )}
          <div className="row end">
            <button type="button" onClick={onClose}>Cancel</button>
            <button
              type="button"
              className="primary"
              disabled={!sim.verified || (!!fix.venueCheck && !checked) || !!P.busy}
              onClick={async () => {
                P.updateInput((i) => applyFix(i, fix.patch));
                await P.withBusy('Saving fixed plan', async () => {
                  const nv = await P.saveVersionFrom(sim.result.assignment, 'repair', { engine: 'browser', computeMs: sim.result.meta.computeMs, basedOnVersionId: v.id, note: `Fix: ${fix.label}`, previous: v.assignment });
                  P.toast('success', `Applied. Draft version ${nv.versionNo}: ${nv.report.metrics.assigned}/${nv.report.metrics.attending} seated.`);
                });
                onClose();
              }}
            >
              Apply fix (new draft)
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}

function TableDrawer({ P, v, tableId, stale, onClose }: { P: Planner; v: PlanVersion; tableId: string | null; stale: boolean; onClose: () => void }) {
  const input = P.event!.input;
  const t = input.tables.find((x) => x.id === tableId);
  const byId = new Map(input.guests.map((g) => [g.id, g]));
  const [moveTo, setMoveTo] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<{ gid: string; reasons: string[] } | null>(null);
  if (!t) return <aside className="drawer card muted">Select a table on the map to see who sits there, move a guest or lock a seat.</aside>;
  const seated = Object.entries(v.assignment)
    .filter(([, tid]) => tid === t.id)
    .map(([gid]) => byId.get(gid))
    .filter((g): g is Guest => !!g)
    .sort((a, b) => a.family.localeCompare(b.family));
  const pinned = new Set(input.constraints.filter((c) => c.type === 'pin').map((c) => (c as { guest: string }).guest));
  const occ = occupancyOf(v, input.guests, input.settings.wheelchairSeats, input.tables);
  const free = (id: string) => {
    const o = occ.get(id);
    return o ? o.cap - o.used : 0;
  };
  const choices = input.tables.filter((x) => x.id !== t.id && x.active !== false).sort((a, b) => Math.sign(free(b.id)) - Math.sign(free(a.id)) || a.id.localeCompare(b.id, undefined, { numeric: true }));

  async function move(g: Guest, to: string) {
    const candidate = { ...v.assignment, [g.id]: to };
    const r = validateAssignment(input, candidate);
    if (!r.valid) {
      setProblem({ gid: g.id, reasons: r.hard.map((h) => h.message) });
      return;
    }
    setProblem(null);
    await P.withBusy('Saving manual move', async () => {
      const nv = await P.saveVersionFrom(candidate, 'manual', { engine: 'manual', basedOnVersionId: v.id, note: `Moved ${g.name} to ${input.tables.find((x) => x.id === to)?.name}`, previous: v.assignment });
      const lost = r.soft.length - v.report.soft.length;
      P.toast('success', `Moved ${g.name}. Draft version ${nv.versionNo}${lost > 0 ? ` — ${lost} more preference(s) unmet` : ''}.`);
    });
  }

  return (
    <aside className="drawer card" aria-label={`${t.name} details`}>
      <header className="row">
        <h2>{t.name}</h2>
        <button type="button" className="icon" onClick={onClose} aria-label="Close table details">✕</button>
      </header>
      <p className="small muted">{seated.length} guests · {t.capacity} seats {t.accessible ? (t.accessVerified ? '· ♿ verified' : '· ♿ not verified') : ''}</p>
      {stale && <p className="small warn-text">Plan is out of date — re-generate before editing seats.</p>}
      <ul className="seat-list">
        {seated.map((g) => (
          <li key={g.id}>
            <div>
              <b>{g.name}</b> {pinned.has(g.id) && <span title="Locked">📌</span>}
              <div className="small muted">{g.family}{g.tags.length ? ` · ${g.tags.join(', ')}` : ''}</div>
            </div>
            <div className="row">
              <label className="sr-only" htmlFor={`mv-${g.id}`}>Move {g.name} to</label>
              <select id={`mv-${g.id}`} value={moveTo[g.id] ?? ''} disabled={stale} onChange={(e) => setMoveTo({ ...moveTo, [g.id]: e.target.value })}>
                <option value="">Move to…</option>
                {choices.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name} — {free(x.id) > 0 ? `${free(x.id)} free` : 'full'}
                  </option>
                ))}
              </select>
              <button type="button" disabled={stale || !moveTo[g.id] || !!P.busy} onClick={() => move(g, moveTo[g.id])}>Move</button>
              <button
                type="button"
                className="icon"
                aria-label={pinned.has(g.id) ? `Unlock ${g.name}` : `Lock ${g.name} to ${t.name}`}
                title={pinned.has(g.id) ? 'Unlock seat' : 'Lock seat at this table'}
                onClick={() => {
                  if (pinned.has(g.id)) {
                    if (confirm(`Unlock ${g.name}? Future plans may move them.`)) P.updateInput((i) => ({ ...i, constraints: i.constraints.filter((c) => !(c.type === 'pin' && c.guest === g.id)) }));
                  } else if (confirm(`Lock ${g.name} to ${t.name}? Every future plan and repair must keep them here. (Re-generate to apply.)`)) {
                    P.updateInput((i) => ({ ...i, constraints: [...i.constraints, { id: `pin_${g.id}_${Date.now().toString(36)}`, type: 'pin', guest: g.id, table: t.id, priority: 'hard', note: `Locked to ${t.name}` }] }));
                  }
                }}
              >
                {pinned.has(g.id) ? '🔓' : '📌'}
              </button>
            </div>
            {problem?.gid === g.id && (
              <div className="callout bad small" role="alert">
                Move rejected by the validator:
                <ul>{problem.reasons.slice(0, 3).map((r, k) => <li key={k}>{r}</li>)}</ul>
              </div>
            )}
          </li>
        ))}
        {!seated.length && <li className="muted">Nobody seated here.</li>}
      </ul>
    </aside>
  );
}
