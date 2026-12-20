import { useMemo, useState } from 'react';
import type { Planner } from '../lib/usePlanner';
import { applyIncident, describeIncident, type Incident } from '../../shared/incidents';
import type { RepairOption, RepairPlan } from '../../shared/repair';
import { isVerifiedAccessible } from '../../shared/venue';
import { isChairMode, rowLabel, seatLabel, seatsOf, walkways } from '../../shared/chairs';
import type { PlanVersion } from '../../shared/plan';
import type { SolveInput } from '../../shared/types';
import { Empty, GuestPicker, StatusPill } from '../components/common';
import { FloorPlan } from '../components/FloorPlan';
import { Icon, type IconName } from '../components/Icon';
import { StepFooter, StepHeader, Section } from '../components/Layout';
import { runRepair } from '../lib/solverClient';
import { occupancyOf } from './SeatingStep';

type Kind = 'late' | 'cancel' | 'heater' | 'aisle' | 'table' | 'wheel';
const KINDS: Array<{ k: Kind; icon: IconName; title: string; sub: string }> = [
  { k: 'late', icon: 'users', title: 'Late guests', sub: 'A family just confirmed' },
  { k: 'cancel', icon: 'x', title: 'Family cancelled', sub: 'Free up their seats' },
  { k: 'heater', icon: 'flame', title: 'Heater failed', sub: 'Nearby tables get colder' },
  { k: 'aisle', icon: 'wheelchair', title: 'Aisle blocked', sub: 'Accessible route unusable' },
  { k: 'table', icon: 'table', title: 'Table closed', sub: 'Rain, wind or breakage' },
  { k: 'wheel', icon: 'wheelchair', title: 'New wheelchair need', sub: 'A guest needs space' },
];

export function DayStep({ P, goPublish, back }: { P: Planner; goPublish: () => void; back: () => void }) {
  const ev = P.event!;
  const pub = P.published;
  const input = ev.input;
  const chairMode = isChairMode(input);
  const seats = seatsOf(input);
  const layout = input.seating?.chairs;
  const noun = chairMode ? 'chair' : 'table';
  const kinds = chairMode ? KINDS.map((x) => (x.k === 'table' ? { ...x, title: 'Row closed' } : x.k === 'heater' ? { ...x, sub: 'Nearby chairs get colder' } : x)) : KINDS;
  const [kind, setKind] = useState<Kind | null>(null);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [plan, setPlan] = useState<(RepairPlan & { ms: number; input: SolveInput }) | null>(null);
  const [choice, setChoice] = useState<RepairOption['key'] | null>(null);
  const [saved, setSaved] = useState<PlanVersion | null>(null);
  const [late, setLate] = useState({ family: '', names: '' });
  const [pick, setPick] = useState({ family: '', heater: '', aisle: '', table: '', wheel: null as string | null });

  const families = useMemo(() => [...new Set(input.guests.filter((g) => g.rsvp !== 'no').map((g) => g.family))].sort(), [input.guests]);
  const heaters = input.venue?.features.filter((f) => f.type === 'heater' && f.active) ?? [];
  const accessible = input.tables.filter((t) => isVerifiedAccessible(t) && t.active !== false);
  const openTables = input.tables.filter((t) => t.active !== false);
  const byId = useMemo(() => new Map(input.guests.map((g) => [g.id, g])), [input.guests]);

  if (!pub)
    return (
      <section className="step" aria-labelledby="h-day">
        <StepHeader id="h-day" title="Wedding day" sub="Replan calmly when things change on the day." />
        <Empty>
          <Icon name="bolt" size={28} />
          <h2>Publish a plan first</h2>
          <p>Emergency changes are planned against the plan guests can see.</p>
          <button type="button" className="primary" onClick={goPublish}>Go to publish</button>
        </Empty>
        <StepFooter back={back} />
      </section>
    );

  // a repair keeps people where they are, which means nothing when the live plan uses the other kind of seat
  if (isChairMode(pub.input) !== chairMode)
    return (
      <section className="step" aria-labelledby="h-day">
        <StepHeader id="h-day" title="Wedding day" sub="Replan calmly when things change on the day." />
        <Empty>
          <Icon name="bolt" size={28} />
          <h2>Publish a {chairMode ? 'chair' : 'table'} plan first</h2>
          <p>Guests see version {pub.versionNo}, which uses {chairMode ? 'tables' : 'chairs'}, but the venue is now set to {chairMode ? 'chairs in rows' : 'tables'}. Publish a new plan, or switch the venue back.</p>
          <button type="button" className="primary" onClick={goPublish}>Go to publish</button>
        </Empty>
        <StepFooter back={back} />
      </section>
    );

  const add = (i: Incident) => {
    setIncidents((xs) => [...xs, i]);
    setPlan(null);
    setSaved(null);
    setKind(null);
  };

  async function preview() {
    await P.withBusy('Planning repair', async () => {
      const t0 = performance.now();
      const ni = incidents.reduce((acc, i) => applyIncident(acc, i), input); // frozen: late-guest ids must match approval
      const r = await runRepair(ni, pub!.assignment);
      setPlan({ ...r, ms: Math.round(performance.now() - t0), input: ni });
      setChoice(r.recommended);
    });
  }

  const chosen = plan?.options.find((o) => o.key === choice);
  const name = (id: string) => byId.get(id)?.name ?? plan?.input.guests.find((g) => g.id === id)?.name ?? id;
  const tname = (id: string) => seatLabel(id, input.tables);
  const moved = (o: RepairOption) => o.changes.relocated.length + o.changes.newlyUnseated.length;
  const retention = (o: RepairOption) => {
    const r = o.result.report.metrics.stability?.retentionRate;
    return r == null ? 'N/A' : `${(r * 100).toFixed(1)}%`;
  };

  async function approve() {
    if (!chosen || !plan || !pub) return;
    const ni = plan.input;
    P.updateInput(() => ni);
    const v = await P.withBusy('Saving repaired plan', () =>
      P.saveVersionFrom(chosen.result.assignment, 'repair', { engine: 'browser', computeMs: chosen.result.meta.computeMs, basedOnVersionId: pub.id, note: incidents.map((i) => describeIncident(i, input)).join('; '), previous: pub.assignment }),
    );
    if (v) {
      setSaved(v);
      setIncidents([]);
      P.toast('success', `Saved as draft version ${v.versionNo}. Guests still see version ${pub.versionNo} until you publish.`);
    }
  }

  return (
    <section className="step day" aria-labelledby="h-day">
      <StepHeader
        id="h-day"
        title="Wedding day"
        sub={
          <>
            Something changed? Choose what happened and compare two repairs. Guests keep seeing <b>version {pub.versionNo}</b> until you publish.
          </>
        }
      />

      <div className="card incident-card">
        <h2 className="card-title">What happened?</h2>
        <div className="incident-picker" role="group" aria-label="Choose what happened">
          {kinds.map((x) => (
            <button key={x.k} type="button" className={`incident-opt ${kind === x.k ? 'on' : ''}`} aria-pressed={kind === x.k} aria-expanded={kind === x.k} onClick={() => setKind(kind === x.k ? null : x.k)}>
              <span className="incident-icon"><Icon name={x.icon} size={20} /></span>
              <span className="incident-title">{x.title}</span>
              <span className="incident-sub">{x.sub}</span>
            </button>
          ))}
        </div>

        {kind && (
          <form
            className="incident-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (kind === 'late') {
                const names = late.names.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean).slice(0, 20);
                if (!names.length) return;
                add({ kind: 'lateGuests', family: late.family.trim() || `${names[0]} (late)`, names });
                setLate({ family: '', names: '' });
              } else if (kind === 'cancel' && pick.family) add({ kind: 'cancelFamily', family: pick.family });
              else if (kind === 'heater' && pick.heater) add({ kind: 'heaterOff', heaterId: pick.heater });
              else if (kind === 'aisle' && pick.aisle) add(chairMode ? { kind: 'walkwayBlocked', walkway: +pick.aisle } : { kind: 'aisleBlocked', tableId: pick.aisle });
              else if (kind === 'table' && pick.table) add(chairMode ? { kind: 'rowClosed', row: +pick.table } : { kind: 'tableClosed', tableId: pick.table });
              else if (kind === 'wheel' && pick.wheel) add({ kind: 'newWheelchair', guestId: pick.wheel });
            }}
          >
            {kind === 'late' && (
              <>
                <label>Household<input value={late.family} maxLength={120} onChange={(e) => setLate({ ...late, family: e.target.value })} placeholder="e.g. Joshi family (late)" /></label>
                <label>Names, separated by commas<input value={late.names} onChange={(e) => setLate({ ...late, names: e.target.value })} placeholder="Anil Joshi, Meera Joshi" autoFocus /></label>
              </>
            )}
            {kind === 'cancel' && (
              <label>
                Family
                <select aria-label="Family that cancelled" value={pick.family} onChange={(e) => setPick({ ...pick, family: e.target.value })}>
                  <option value="">Choose family…</option>
                  {families.map((f) => <option key={f} value={f}>{f}</option>)}
                </select>
              </label>
            )}
            {kind === 'heater' && (
              <label>
                Heater
                <select aria-label="Heater that failed" value={pick.heater} onChange={(e) => setPick({ ...pick, heater: e.target.value })}>
                  <option value="">Choose heater…</option>
                  {heaters.map((h) => <option key={h.id} value={h.id}>{h.label ?? h.id}</option>)}
                </select>
              </label>
            )}
            {chairMode && kind === 'aisle' && (
              <label>
                Blocked aisle
                <select aria-label="Aisle that is blocked" value={pick.aisle} onChange={(e) => setPick({ ...pick, aisle: e.target.value })}>
                  <option value="">Choose aisle…</option>
                  {walkways(layout!).map((w) => <option key={w.index} value={w.index}>{w.label} · {w.spaces.filter((s) => layout!.verified.includes(s)).length} wheelchair spaces</option>)}
                </select>
              </label>
            )}
            {chairMode && kind === 'table' && (
              <label>
                Row
                <select aria-label="Row that is closed" value={pick.table} onChange={(e) => setPick({ ...pick, table: e.target.value })}>
                  <option value="">Choose row…</option>
                  {Array.from({ length: layout!.rows }, (_, r) => <option key={r} value={r}>Row {rowLabel(r)}</option>)}
                </select>
              </label>
            )}
            {!chairMode && kind === 'aisle' && (
              <label>
                Table with the blocked route
                <select aria-label="Table whose accessible route is blocked" value={pick.aisle} onChange={(e) => setPick({ ...pick, aisle: e.target.value })}>
                  <option value="">Choose table…</option>
                  {accessible.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </label>
            )}
            {!chairMode && kind === 'table' && (
              <label>
                Table
                <select aria-label="Table that is closed" value={pick.table} onChange={(e) => setPick({ ...pick, table: e.target.value })}>
                  <option value="">Choose table…</option>
                  {openTables.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </label>
            )}
            {kind === 'wheel' && (
              <div className="field">
                <span className="field-label">Guest</span>
                <GuestPicker guests={input.guests.filter((g) => g.rsvp !== 'no' && !g.tags.includes('wheelchair'))} value={pick.wheel} onChange={(id) => setPick({ ...pick, wheel: id })} label="Guest who needs wheelchair space" />
              </div>
            )}
            <div className="row end">
              <button type="button" className="ghost" onClick={() => setKind(null)}>Cancel</button>
              <button type="submit" className="secondary"><Icon name="plus" size={16} /> Add change</button>
            </div>
          </form>
        )}

        {incidents.length > 0 && (
          <div className="changes">
            <ul className="chips" aria-label="Changes to plan for">
              {incidents.map((i, k) => (
                <li key={k}>
                  {describeIncident(i, input)}
                  <button type="button" className="icon" aria-label="Remove change" onClick={() => (setIncidents(incidents.filter((_, j) => j !== k)), setPlan(null))}>
                    <Icon name="x" size={14} />
                  </button>
                </li>
              ))}
            </ul>
            <div className="row">
              <button type="button" className="ghost" onClick={() => (setIncidents([]), setPlan(null), setSaved(null))}>Clear</button>
              <button type="button" className="primary" disabled={!!P.busy} onClick={preview}>
                <Icon name="sparkle" /> Preview repair options
              </button>
            </div>
          </div>
        )}
      </div>

      {plan && chosen && (
        <>
          <div className="results-head">
            <h2>Repair options</h2>
            <div className="decision">
              {!saved ? (
                <button type="button" className="primary" disabled={!!P.busy} onClick={approve}>
                  <Icon name="check" /> Approve as draft
                </button>
              ) : (
                <>
                  <span className="small">Draft v{saved.versionNo} saved <StatusPill status={saved.status} /></span>
                  <button type="button" className="primary" disabled={saved.status !== 'FEASIBLE_COMPLETE' || !!P.busy} onClick={async () => (await P.publish(saved.id)) && (setSaved(null), setPlan(null))}>
                    <Icon name="send" /> Publish version {saved.versionNo}
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="impact" aria-label="Impact of the chosen repair">
            <div className="impact-main">
              <span className="impact-label">Kept their {noun}</span>
              <span className="impact-value">{retention(chosen)}</span>
            </div>
            <div className="impact-bars">
              <div className="bar-row">
                <span className="bar-label">{chosen.label}</span>
                <span className="bar"><span className="fill ours" style={{ width: `${Math.max(1.5, (moved(chosen) / Math.max(1, plan.fresh?.moved ?? moved(chosen))) * 100)}%` }} /></span>
                <b>{moved(chosen)} moved</b>
              </div>
              {plan.fresh && (
                <div className="bar-row">
                  <span className="bar-label">Fresh re-solve</span>
                  <span className="bar"><span className="fill fresh" style={{ width: '100%' }} /></span>
                  <b>{plan.fresh.moved} moved</b>
                </div>
              )}
              <p className="small muted">
                {plan.fresh ? `For comparison, re-solving from scratch would move ${plan.fresh.moved} already-seated guests. ` : ''}Computed in {plan.ms} ms in this browser.
              </p>
            </div>
          </div>

          <div className="options" role="radiogroup" aria-label="Repair strategy">
            {plan.options.map((o) => (
              <label key={o.key} className={`option ${choice === o.key ? 'chosen' : ''}`}>
                <input type="radio" name="repair" checked={choice === o.key} onChange={() => setChoice(o.key)} />
                <span className="option-head">
                  <b>{o.label}</b>
                  {plan.publishable && plan.recommended === o.key && <span className="pill ok">Recommended</span>}
                  <StatusPill status={o.result.status} />
                </span>
                <span className="option-stats">
                  <span><b>{moved(o)}</b> moved</span>
                  <span><b>{o.changes.newlySeated.length}</b> newly seated</span>
                  <span><b>{retention(o)}</b> kept {noun}</span>
                  <span><b>{o.result.report.metrics.elders.warm}/{o.result.report.metrics.elders.total}</b> elders warm</span>
                </span>
              </label>
            ))}
          </div>
          <p className="small muted why">
            <Icon name="info" size={14} /> {plan.publishable && !plan.identical ? 'Why recommended: ' : ''}{plan.why}
          </p>

          {chosen.result.report.unseated.length > 0 && (
            <div className="callout bad">
              <b>{chosen.result.report.unseated.length} guest(s) without a seat</b> — this repair can't be published as is.
              <ul>{chosen.result.report.unseated.slice(0, 6).map((u) => <li key={u.guestId}>{name(u.guestId)}: {u.reason}</li>)}</ul>
            </div>
          )}

          <div className="before-after">
            <figure>
              <figcaption>Before · live version {pub.versionNo}</figcaption>
              <FloorPlan tables={seats} venue={input.venue} mode="view" occupancy={occupancyOf(pub, input.guests, input.settings.wheelchairSeats, seats)} highlight={new Set(chosen.changes.affectedTables)} highlightLabel="changes in this repair" ariaLabel={`Live plan before the repair; ${noun}s that change are ringed`} showRadius={false} />
            </figure>
            <figure>
              <figcaption>After · {chosen.label.toLowerCase()}</figcaption>
              <FloorPlan
                tables={seatsOf(plan.input)}
                venue={plan.input.venue}
                mode="view"
                occupancy={occupancyOf({ assignment: chosen.result.assignment } as PlanVersion, plan.input.guests, input.settings.wheelchairSeats, seatsOf(plan.input))}
                highlight={new Set(chosen.changes.affectedTables)}
                highlightLabel="changed in this repair"
                ariaLabel={`Plan after repair; changed ${noun}s are ringed`}
                showRadius={false}
              />
            </figure>
          </div>
          <p className="small muted">Ringed {noun}s change — {chosen.changes.affectedTables.length} of {seats.length}. {chosen.changes.unchanged} guests keep their seat.</p>

          <Section title="Staff change list" count={chosen.changes.relocated.length + chosen.changes.newlySeated.length + chosen.changes.newlyUnseated.length}>
            <div className="staff-list" id="staff-list">
              <div className="table-wrap">
                <table className="grid small">
                  <thead><tr><th>Guest</th><th>Was</th><th>Now</th></tr></thead>
                  <tbody>
                    {chosen.changes.relocated.map((r) => <tr key={r.guestId}><td>{name(r.guestId)}</td><td>{tname(r.from)}</td><td><b>{tname(r.to)}</b></td></tr>)}
                    {chosen.changes.newlySeated.map((r) => <tr key={r.guestId}><td>{name(r.guestId)}</td><td className="muted">new</td><td><b>{tname(r.to)}</b></td></tr>)}
                    {chosen.changes.newlyUnseated.map((r) => <tr key={r.guestId}><td>{name(r.guestId)}</td><td>{tname(r.from)}</td><td className="bad-text">no seat</td></tr>)}
                    {chosen.changes.cancelled.map((r) => <tr key={r.guestId} className="muted"><td>{name(r.guestId)}</td><td>{tname(r.from)}</td><td>cancelled</td></tr>)}
                  </tbody>
                </table>
              </div>
              <button type="button" className="ghost small" onClick={() => (document.body.classList.add('print-staff'), window.print(), setTimeout(() => document.body.classList.remove('print-staff'), 500))}>
                <Icon name="print" size={16} /> Print change list
              </button>
            </div>
          </Section>
        </>
      )}
      <StepFooter back={back} />
    </section>
  );
}
