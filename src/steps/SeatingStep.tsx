import { useEffect, useMemo, useRef, useState } from 'react';
import type { Planner } from '../lib/usePlanner';
import type { Guest, SolveResult } from '../../shared/types';
import { isStale, type PlanVersion } from '../../shared/plan';
import { seatUnitsOf } from '../../shared/units';
import { chairExists, footprint, isChairId, isChairMode, parseChair, seatLabel, seatsOf, type Chair } from '../../shared/chairs';
import { capacityReport } from '../../shared/capacity';
import { validateAssignment } from '../../shared/validate';
import { applyFix, buildConflictCards, type ConflictCard, type Fix, type FixSimulation } from '../../shared/conflicts';
import { FloorPlan, ZoneLegend, type TableBadge } from '../components/FloorPlan';
import { MetricsGrid, Modal, StatusPill, Empty } from '../components/common';
import { Icon } from '../components/Icon';
import { StepHeader, StepFooter, Section } from '../components/Layout';
import type { Metrics } from '../../shared/types';
import { runSimulateFix } from '../lib/solverClient';

export const asResult = (v: PlanVersion): SolveResult =>
  ({ status: v.status, assignment: v.assignment, unseated: v.report.unseated.map((u) => u.guestId), report: v.report, moved: [], score: 0 }) as unknown as SolveResult;

export function occupancyOf(v: Pick<PlanVersion, 'assignment'> | undefined, guests: Guest[], wheelchairSeats: number, tables: { id: string; capacity: number }[]) {
  const m = new Map<string, TableBadge>();
  for (const t of tables) m.set(t.id, { used: 0, cap: t.capacity });
  if (!v) return m;
  const byId = new Map(guests.map((g) => [g.id, g]));
  for (const [gid, tid] of Object.entries(v.assignment)) {
    const g = byId.get(gid);
    const b = m.get(tid);
    if (!g || !b) continue;
    const units = seatUnitsOf(g, { wheelchairSeats });
    if (!isChairId(tid)) {
      b.used += units;
      continue;
    }
    b.used = 1;
    b.label = g.name;
    if (units === 1) continue;
    // a wheelchair user also needs the clear chairs beside the space
    const i = chairIndex(tables as Chair[]).get(tid)!;
    const c = (tables as Chair[])[i];
    const f = footprint(c, units);
    for (let k = f?.from ?? c.col; k <= (f?.to ?? c.col); k++) {
      const x = m.get(tables[i + k - c.col].id);
      if (x && k !== c.col) (x.used = 1), (x.label = `Clear space for ${g.name}`);
    }
  }
  return m;
}

const chairIndex = (chairs: Chair[]) => new Map(chairs.map((c, i) => [c.id, i]));

export function KeyMetrics({ m, chair }: { m: Metrics; chair?: boolean }) {
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '');
  const tiles = [
    { k: 'Seated', v: `${m.assigned}/${m.attending}`, sub: m.unseated ? `${m.unseated} still need a seat` : 'everyone has a seat', tone: m.unseated ? 'bad' : 'ok', icon: 'users' as const },
    { k: 'Wheelchair access', v: m.wheelchair.total ? `${m.wheelchair.compliant}/${m.wheelchair.total}` : 'N/A', sub: m.wheelchair.total ? chair ? 'in verified spaces' : 'at verified accessible tables' : 'no wheelchair users', tone: !m.wheelchair.total ? '' : m.wheelchair.compliant < m.wheelchair.total ? 'bad' : 'ok', icon: 'wheelchair' as const },
    { k: 'Elders in warm seats', v: m.elders.total ? `${m.elders.warm}/${m.elders.total}` : 'N/A', sub: m.elders.total ? `${pct(m.elders.warm, m.elders.total)} warm · ${m.elders.draughty} draughty` : '', tone: m.elders.draughty ? 'warn' : '', icon: 'flame' as const },
    { k: 'Families together', v: m.families.total ? `${m.families.together}/${m.families.total}` : 'N/A', sub: m.families.unavoidableSplit ? `${m.families.unavoidableSplit} too big for one table` 
        : chair ? 'in touching chairs' : 'all at one table', tone: '', icon: 'users' as const },
  ];
  return (
    <dl className="key-metrics">
      {tiles.map((t) => (
        <div key={t.k} className={`metric ${t.tone}`}>
          <dt><Icon name={t.icon} size={16} /> {t.k}</dt>
          <dd>
            {t.v}
            {t.sub && <small>{t.sub}</small>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function SeatingStep({ P, next, back, useCloud, openVenue }: { P: Planner; next: () => void; back: () => void; useCloud: boolean; openVenue: () => void }) {
  const input = P.event!.input;
  const chairMode = isChairMode(input);
  const seats = seatsOf(input);
  const v = P.latest;
  const stale = isStale(P.event!, v);
  const [sel, setSel] = useState<string | null>(null);
  const [find, setFind] = useState('');
  const [fixFor, setFixFor] = useState<{ card: ConflictCard; fix: Fix } | null>(null);
  const byId = useMemo(() => new Map(input.guests.map((g) => [g.id, g])), [input.guests]);
  const occ = useMemo(() => occupancyOf(v, input.guests, input.settings.wheelchairSeats, seats), [v, input, seats]);
  const cap = useMemo(() => capacityReport(input), [input]);
  const short = cap.blockers;
  const planChairs = v ? isChairMode(v.input) : chairMode;
  const otherMode = planChairs !== chairMode;
  const cards = useMemo(() => (v && !stale ? buildConflictCards(input, asResult(v)) : []), [v, stale, input]);
  const blockers = cards.filter((c) => c.severity === 'blocker');
  const warnings = cards.filter((c) => c.severity === 'warning');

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

  const solve = () => P.solveNow({ useCloud });
  const live = v && P.published?.id === v.id;
  const banner = !v
    ? null
    : stale
      ? { tone: 'warn', icon: 'clock' as const, title: 'Out of date', text: otherMode ? `This plan seats guests ${planChairs ? 'in chairs' : 'at tables'}, but the venue is now set to ${chairMode ? 'chairs in rows' : 'tables'}. Generate a new plan before publishing.` : 'Guests, venue or rules changed after this plan was made. This plan is out of date. Generate a new one before publishing.' }
      : v.status === 'FEASIBLE_COMPLETE'
        ? { tone: 'ok', icon: 'check' as const, title: live ? 'Published' : 'Ready to publish', text: live ? 'This is the plan guests see.' : 'Everyone is seated and every mandatory rule holds.' }
        : { tone: 'bad', icon: 'alert' as const, title: `${v.report.unseated.length} guest${v.report.unseated.length === 1 ? '' : 's'} still need a seat`, text: 'The plan is safe but incomplete. See what is blocking below.' };

  return (
    <section className="step" aria-labelledby="h-seating">
      <StepHeader
        id="h-seating"
        title="Seating"
        sub="Generate a plan, then review it on the map. Every plan passes an independent safety check before it can be published."
        actions={
          v ? (
            <button type="button" className="secondary" disabled={!!P.busy || !input.guests.length} onClick={solve}>
              <Icon name="sparkle" /> Re-generate plan
            </button>
          ) : undefined
        }
      />

      {short.length > 0 && (!v || stale) && (
        <div className="callout warn" role="status">
          <b>Some guests will not get a seat.</b>
          <ul>{short.map((b, k) => <li key={k}>{b}</li>)}</ul>
          <p className="small">You can still generate a plan, but it cannot be published until this is fixed. <button type="button" className="ghost small" onClick={openVenue}>See suggestions in Venue</button></p>
        </div>
      )}
      {!v ? (
        <Empty>
          <Icon name="seating" size={28} />
          <h2>No plan yet</h2>
          <p>We'll seat {input.guests.filter((g) => g.rsvp !== 'no').length} guests across {seats.filter((t) => t.active !== false).length} {chairMode ? 'chairs' : 'tables'}, keeping everyone safe and comfortable. It takes about a second.</p>
          <button type="button" className="primary" disabled={!!P.busy || !input.guests.length} onClick={solve}>
            <Icon name="sparkle" /> Generate seating plan
          </button>
        </Empty>
      ) : (
        <>
          <div className={`plan-banner status-row ${banner!.tone}`} role={stale ? 'alert' : undefined}>
            <span className="banner-icon"><Icon name={banner!.icon} size={22} /></span>
            <div className="banner-text">
              <div className="banner-title">
                {banner!.title} <StatusPill status={v.status} stale={stale} />
              </div>
              <p>{banner!.text}</p>
              <p className="banner-meta">
                Version {v.versionNo} · {new Date(v.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                {P.lastRun && P.lastRun.versionId === v.id ? (
                  <span className="run-info">
                    {' '}· solved by {P.lastRun.engine === 'aws-lambda' ? 'AWS Lambda' : 'this browser'} in {P.lastRun.computeMs} ms{P.lastRun.correlationId ? ` · request ${P.lastRun.correlationId}` : ''}
                    {P.lastRun.note ? ` · ${P.lastRun.note}` : ''}
                  </span>
                ) : (
                  <> · {v.engine === 'aws-lambda' ? 'AWS Lambda' : v.engine === 'manual' ? 'manual edit' : 'browser'}</>
                )}
              </p>
            </div>
            <div className="banner-action">
              {stale ? (
                <button type="button" className="primary" onClick={solve} disabled={!!P.busy}>Generate new plan</button>
              ) : v.status === 'FEASIBLE_COMPLETE' && !live ? (
                <button type="button" className="primary" onClick={next}>Review & publish <Icon name="chevronRight" /></button>
              ) : null}
            </div>
          </div>

          {stale && (
            <p className="small warn-text old-results">
              <b>Results of version {v.versionNo}, before your latest changes.</b> Now: {cap.unitsNeeded} {chairMode ? 'chairs' : 'seats'} needed, {cap.unitsAvailable} available, {cap.verifiedSpaces} verified wheelchair space{cap.verifiedSpaces === 1 ? '' : 's'} for {cap.wheelchairUsers} wheelchair user{cap.wheelchairUsers === 1 ? '' : 's'}.
              {otherMode && ' The map below shows the new layout with nobody placed yet.'}
            </p>
          )}
          <KeyMetrics m={v.report.metrics} chair={planChairs} />

          {blockers.length > 0 && (
            <Section title="Must fix" count={blockers.length} tone="bad">
              <div className="conflicts">
                {blockers.map((c) => (
                  <ConflictView key={c.id} c={c} byId={byId} onFix={(f) => setFixFor({ card: c, fix: f })} busy={!!P.busy} />
                ))}
              </div>
            </Section>
          )}
          {warnings.length > 0 && (
            <Section title="Worth a look" count={warnings.length} tone="warn" defaultOpen={blockers.length === 0}>
              <div className="conflicts">
                {warnings.map((c) => (
                  <ConflictView key={c.id} c={c} byId={byId} onFix={(f) => setFixFor({ card: c, fix: f })} busy={!!P.busy} />
                ))}
              </div>
            </Section>
          )}

          <div className="map-col">
            <div className="map-toolbar">
              <label className="search-field grow">
                <Icon name="search" />
                <span className="sr-only">Find a guest on the map</span>
                <input type="search" placeholder="Find a guest or family" value={find} onChange={(e) => setFind(e.target.value)} />
              </label>
              {find && <span className="small muted" aria-live="polite">{found.size} {chairMode ? 'chair' : 'table'}{found.size === 1 ? '' : 's'}</span>}
              <span className="small muted hide-sm">{chairMode ? 'Select a chair to see who sits in its row' : 'Select a table to see who sits there'}</span>
            </div>
            <FloorPlan tables={seats} venue={input.venue} mode="view" selected={sel} onSelect={setSel} occupancy={occ} highlight={found} highlightLabel="matches your search" ariaLabel="Seating plan map" />
            <ZoneLegend chairs={chairMode} />
          </div>

          <Section title="Details & notes" defaultOpen={false}>
            {stale && <p className="small warn-text">These details are for version {v.versionNo}, before your latest changes.</p>}
            <MetricsGrid m={v.report.metrics} compact chair={planChairs} />
            {v.report.unseated.length > 0 && (
              <>
                <h3>Guests without a seat</h3>
                <ul className="notes">
                  {v.report.unseated.map((u) => (
                    <li key={u.guestId}>
                      <b>{byId.get(u.guestId)?.name}</b>: {u.reason} {u.proven ? <span className="pill bad">proven</span> : <span className="pill warn">not proven</span>}
                    </li>
                  ))}
                </ul>
              </>
            )}
            {v.report.soft.length > 0 && (
              <>
                <h3>Preferences not met</h3>
                <ul className="notes">{v.report.soft.map((x, k) => <li key={k}>{x.message}</li>)}</ul>
              </>
            )}
            <h3>Venue notes</h3>
            <ul className="notes">{v.report.venue.map((x, k) => <li key={k}>{x.message}</li>)}</ul>
            {v.report.warnings.length > 0 && (
              <>
                <h3>Warnings</h3>
                <ul className="notes">{v.report.warnings.map((x, k) => <li key={k}>{x.message}</li>)}</ul>
              </>
            )}
          </Section>
        </>
      )}

      <StepFooter back={back} next={v ? next : undefined} nextLabel="Continue to publish" />

      {sel && v && <TableDrawer P={P} v={v} tableId={sel} stale={stale} onClose={() => setSel(null)} />}
      {fixFor && v && <FixPreview P={P} v={v} card={fixFor.card} fix={fixFor.fix} onClose={() => setFixFor(null)} />}
    </section>
  );
}

function ConflictView({ c, byId, onFix, busy }: { c: ConflictCard; byId: Map<string, Guest>; onFix: (f: Fix) => void; busy: boolean }) {
  return (
    <article className={`conflict ${c.severity}`}>
      <h3>{c.title}</h3>
      <p>{c.cause}</p>
      {c.guests.length > 0 && <p className="small muted">Affects: {c.guests.slice(0, 6).map((g) => byId.get(g)?.name ?? g).join(', ')}{c.guests.length > 6 ? ` and ${c.guests.length - 6} more` : ''}</p>}
      <div className="row wrap">
        {c.fixes.map((f) => (
          <button key={f.id} type="button" className="secondary small" onClick={() => onFix(f)} disabled={busy}>
            Preview: {f.label}
          </button>
        ))}
        {!c.fixes.length && <span className="small muted">Edit the rules or venue to resolve this.</span>}
      </div>
    </article>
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
  const chairMode = isChairMode(input);
  const seats = seatsOf(input);
  const t = seats.find((x) => x.id === tableId);
  const byId = new Map(input.guests.map((g) => [g.id, g]));
  const [moveTo, setMoveTo] = useState<Record<string, string>>({});
  const [openMove, setOpenMove] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ gid: string; reasons: string[] } | null>(null);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    ref.current?.focus();
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [tableId, onClose]);
  if (!t) return null;
  const seated = Object.entries(v.assignment)
    .filter(([, tid]) => (chairMode ? isChairId(tid) && parseChair(tid)?.row === t.row : tid === t.id))
    .map(([gid]) => byId.get(gid))
    .filter((g): g is Guest => !!g)
    .sort((a, b) => (chairMode ? parseChair(v.assignment[a.id])!.col - parseChair(v.assignment[b.id])!.col : a.family.localeCompare(b.family)));
  const pinned = new Set(input.constraints.filter((c) => c.type === 'pin').map((c) => (c as { guest: string }).guest));
  const occ = occupancyOf(v, input.guests, input.settings.wheelchairSeats, seats);
  const free = (id: string) => {
    const o = occ.get(id);
    return o ? o.cap - o.used : 0;
  };
  const choices = chairMode ? [] : input.tables.filter((x) => x.id !== t.id && x.active !== false).sort((a, b) => Math.sign(free(b.id)) - Math.sign(free(a.id)) || a.id.localeCompare(b.id, undefined, { numeric: true }));

  async function move(g: Guest, to: string) {
    const candidate = { ...v.assignment, [g.id]: to };
    // a chair holds one person, so moving into a taken chair swaps the two guests
    const other = chairMode ? Object.keys(v.assignment).find((x) => v.assignment[x] === to && x !== g.id) : undefined;
    if (other) candidate[other] = v.assignment[g.id];
    const r = validateAssignment(input, candidate);
    if (!r.valid) {
      setProblem({ gid: g.id, reasons: r.hard.map((h) => h.message) });
      return;
    }
    setProblem(null);
    await P.withBusy('Saving manual move', async () => {
      const nv = await P.saveVersionFrom(candidate, 'manual', { engine: 'manual', basedOnVersionId: v.id, note: other ? `Swapped ${g.name} and ${byId.get(other)?.name}` : `Moved ${g.name} to ${seatLabel(to, input.tables)}`, previous: v.assignment });
      const lost = r.soft.length - v.report.soft.length;
      P.toast('success', `${other ? `Swapped ${g.name} and ${byId.get(other)?.name}` : `Moved ${g.name}`}. Draft version ${nv.versionNo}${lost > 0 ? ` — ${lost} more preference(s) unmet` : ''}.`);
    });
  }

  return (
    <aside className="drawer" role="dialog" aria-modal="false" aria-labelledby="drawer-title" ref={ref} tabIndex={-1}>
      <header className="drawer-head">
        <div>
          <h2 id="drawer-title">{seatLabel(t.id, input.tables)}</h2>
          {chairMode ? <p className="small muted">{occ.get(t.id)?.label ?? 'Nobody sits here'} · everyone in this row is listed below</p> : <p className="small muted">{seated.length} guests · {t.capacity} seats{t.accessible ? (t.accessVerified ? ' · wheelchair access verified' : ' · access not verified') : ''}{t.nearStage ? ' · near stage' : ''}</p>}
        </div>
        <button type="button" className="icon" onClick={onClose} aria-label={chairMode ? 'Close row details' : 'Close table details'}><Icon name="x" /></button>
      </header>
      {stale && <p className="small warn-text">This plan is out of date — generate a new one before moving guests.</p>}
      <ul className="seat-list">
        {seated.map((g) => (
          <li key={g.id} className={chairMode && v.assignment[g.id] === t.id ? 'current' : undefined}>
            <div className="seat-who">
              {chairMode && <span className="pill">{v.assignment[g.id].slice(2)}</span>} <b>{g.name}</b> {pinned.has(g.id) && <span className="locked" title={chairMode ? 'Locked to this chair' : 'Locked to this table'}><Icon name="lock" size={14} label="locked" /></span>}
              <div className="small muted">{g.family}{g.tags.length ? ` · ${g.tags.join(', ')}` : ''}</div>
            </div>
            <div className="seat-actions">
              <button type="button" className="ghost small" disabled={stale} aria-expanded={openMove === g.id} aria-label={`Move ${g.name}`} onClick={() => setOpenMove(openMove === g.id ? null : g.id)}>
                Move…
              </button>
              <button
                type="button"
                className="icon"
                aria-label={pinned.has(g.id) ? `Unlock ${g.name}` : `Lock ${g.name} to ${seatLabel(v.assignment[g.id], input.tables)}`}
                title={pinned.has(g.id) ? 'Unlock seat' : chairMode ? 'Lock to this chair' : 'Lock seat at this table'}
                onClick={() => {
                  const here = v.assignment[g.id];
                  const hereName = seatLabel(here, input.tables);
                  if (pinned.has(g.id)) {
                    if (confirm(`Unlock ${g.name}? Future plans may move them.`)) P.updateInput((i) => ({ ...i, constraints: i.constraints.filter((c) => !(c.type === 'pin' && c.guest === g.id)) }));
                  } else if (confirm(`Lock ${g.name} to ${hereName}? Every future plan and repair must keep them here. (Re-generate to apply.)`)) {
                    P.updateInput((i) => ({ ...i, constraints: [...i.constraints, { id: `pin_${g.id}_${Date.now().toString(36)}`, type: 'pin', guest: g.id, table: here, priority: 'hard', note: `Locked to ${hereName}` }] }));
                  }
                }}
              >
                <Icon name={pinned.has(g.id) ? 'unlock' : 'lock'} size={16} />
              </button>
            </div>
            {openMove === g.id && (
              <div className="move-row">
                <label className="sr-only" htmlFor={`mv-${g.id}`}>Move {g.name} to</label>
                {chairMode ? (
                  <input id={`mv-${g.id}`} value={moveTo[g.id] ?? ''} placeholder="Chair, e.g. C12" maxLength={5} autoComplete="off" onChange={(e) => setMoveTo({ ...moveTo, [g.id]: e.target.value.toUpperCase().replace(/\s/g, '') })} />
                ) : (
                <select id={`mv-${g.id}`} value={moveTo[g.id] ?? ''} onChange={(e) => setMoveTo({ ...moveTo, [g.id]: e.target.value })}>
                  <option value="">Choose a table…</option>
                  {choices.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name} — {free(x.id) > 0 ? `${free(x.id)} free` : 'full'}
                    </option>
                  ))}
                </select>
                )}
                {(() => {
                  const to = chairMode ? `c:${moveTo[g.id] ?? ''}` : moveTo[g.id];
                  const ok = chairMode ? chairExists(input.seating!.chairs!, to) && to !== v.assignment[g.id] : !!to;
                  const there = chairMode && ok ? occ.get(to)?.label : undefined;
                  return <button type="button" className="primary small" disabled={!ok || !!P.busy} onClick={() => move(g, to)}>{there && !there.startsWith('Clear space') ? `Swap with ${there}` : 'Confirm move'}</button>;
                })()}
              </div>
            )}
            {problem?.gid === g.id && (
              <div className="callout bad small" role="alert">
                Move rejected by the validator:
                <ul>{problem.reasons.slice(0, 3).map((r, k) => <li key={k}>{r}</li>)}</ul>
              </div>
            )}
          </li>
        ))}
        {!seated.length && <li className="muted">{chairMode ? 'Nobody sits in this row.' : 'Nobody seated here.'}</li>}
      </ul>
    </aside>
  );
}
