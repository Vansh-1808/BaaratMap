import { useMemo, useState } from 'react';
import type { Planner } from '../lib/usePlanner';
import { applyIncident, describeIncident, type Incident } from '../../shared/incidents';
import type { RepairOption, RepairPlan } from '../../shared/repair';
import { familyKey } from '../../shared/units';
import { isVerifiedAccessible } from '../../shared/venue';
import type { PlanVersion } from '../../shared/plan';
import { GuestPicker, MetricsGrid, StatusPill } from '../components/common';
import { FloorPlan } from '../components/FloorPlan';
import { runRepair } from '../lib/solverClient';
import { occupancyOf } from './SeatingStep';

export function DayStep({ P, goPublish }: { P: Planner; goPublish: () => void }) {
  const ev = P.event!;
  const pub = P.published;
  const input = ev.input;
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [plan, setPlan] = useState<(RepairPlan & { ms: number; input: ReturnType<typeof applyIncident> }) | null>(null);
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
      <section className="step">
        <h1>6 · Wedding-day command centre</h1>
        <div className="empty">
          Publish a plan first — emergency changes are planned against the live version. <button type="button" className="link" onClick={goPublish}>Go to Publish</button>
        </div>
      </section>
    );

  const add = (i: Incident) => {
    setIncidents((xs) => [...xs, i]);
    setPlan(null);
    setSaved(null);
  };
  const newInput = () => incidents.reduce((acc, i) => applyIncident(acc, i), input);

  async function preview() {
    await P.withBusy('Planning repair', async () => {
      const t0 = performance.now();
      const ni = newInput(); // frozen: late-guest ids must match between preview and approval
      const r = await runRepair(ni, pub!.assignment);
      setPlan({ ...r, ms: Math.round(performance.now() - t0), input: ni });
      setChoice(r.recommended);
    });
  }

  const chosen = plan?.options.find((o) => o.key === choice);
  const name = (id: string) => byId.get(id)?.name ?? plan?.input.guests.find((g) => g.id === id)?.name ?? id;
  const tname = (id: string) => input.tables.find((t) => t.id === id)?.name ?? id;

  return (
    <section className="step" aria-labelledby="h-day">
      <div className="step-head">
        <div>
          <h1 id="h-day">6 · Wedding-day command centre</h1>
          <p className="muted">Something changed? Add what happened, preview two evaluated repairs against the <b>live version {pub.versionNo}</b>, then approve and publish. Nothing changes for guests until you publish.</p>
        </div>
      </div>

      <div className="card">
        <h2>What happened?</h2>
        <div className="incident-grid">
          <form
            className="incident"
            onSubmit={(e) => {
              e.preventDefault();
              const names = late.names.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean).slice(0, 20);
              if (!names.length) return;
              add({ kind: 'lateGuests', family: late.family.trim() || `${names[0]} (late)`, names });
              setLate({ family: '', names: '' });
            }}
          >
            <h3>Late guests confirmed</h3>
            <label>Household<input value={late.family} maxLength={120} onChange={(e) => setLate({ ...late, family: e.target.value })} placeholder="e.g. Joshi family (late)" /></label>
            <label>Names (comma separated)<input value={late.names} onChange={(e) => setLate({ ...late, names: e.target.value })} placeholder="Anil Joshi, Meera Joshi" /></label>
            <button type="submit">Add</button>
          </form>
          <div className="incident">
            <h3>Family cancelled</h3>
            <select aria-label="Family that cancelled" value={pick.family} onChange={(e) => setPick({ ...pick, family: e.target.value })}>
              <option value="">Choose family…</option>
              {families.map((f) => <option key={f} value={f}>{f}</option>)}
            </select>
            <button type="button" disabled={!pick.family} onClick={() => add({ kind: 'cancelFamily', family: pick.family })}>Add</button>
          </div>
          <div className="incident">
            <h3>Heater failed</h3>
            <select aria-label="Heater that failed" value={pick.heater} onChange={(e) => setPick({ ...pick, heater: e.target.value })}>
              <option value="">Choose heater…</option>
              {heaters.map((h) => <option key={h.id} value={h.id}>{h.label ?? h.id}</option>)}
            </select>
            <button type="button" disabled={!pick.heater} onClick={() => add({ kind: 'heaterOff', heaterId: pick.heater })}>Add</button>
          </div>
          <div className="incident">
            <h3>Accessible aisle blocked</h3>
            <select aria-label="Table whose accessible route is blocked" value={pick.aisle} onChange={(e) => setPick({ ...pick, aisle: e.target.value })}>
              <option value="">Choose table…</option>
              {accessible.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            <button type="button" disabled={!pick.aisle} onClick={() => add({ kind: 'aisleBlocked', tableId: pick.aisle })}>Add</button>
          </div>
          <div className="incident">
            <h3>Table closed</h3>
            <select aria-label="Table that is closed" value={pick.table} onChange={(e) => setPick({ ...pick, table: e.target.value })}>
              <option value="">Choose table…</option>
              {openTables.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            <button type="button" disabled={!pick.table} onClick={() => add({ kind: 'tableClosed', tableId: pick.table })}>Add</button>
          </div>
          <div className="incident">
            <h3>Guest now needs wheelchair space</h3>
            <GuestPicker guests={input.guests.filter((g) => g.rsvp !== 'no' && !g.tags.includes('wheelchair'))} value={pick.wheel} onChange={(id) => setPick({ ...pick, wheel: id })} label="Guest who needs wheelchair space" />
            <button type="button" disabled={!pick.wheel} onClick={() => add({ kind: 'newWheelchair', guestId: pick.wheel! })}>Add</button>
          </div>
        </div>

        {incidents.length > 0 && (
          <>
            <ul className="chips" aria-label="Changes to plan for">
              {incidents.map((i, k) => (
                <li key={k}>
                  {describeIncident(i, input)}
                  <button type="button" className="icon" aria-label="Remove change" onClick={() => (setIncidents(incidents.filter((_, j) => j !== k)), setPlan(null))}>✕</button>
                </li>
              ))}
            </ul>
            <div className="row">
              <button type="button" className="primary big" disabled={!!P.busy} onClick={preview}>Preview repair options</button>
              <button type="button" onClick={() => (setIncidents([]), setPlan(null), setSaved(null))}>Cancel all</button>
            </div>
          </>
        )}
      </div>

      {plan && (
        <>
          <div className="options">
            {plan.options.map((o) => (
              <label key={o.key} className={`card option ${choice === o.key ? 'chosen' : ''}`}>
                <input type="radio" name="repair" checked={choice === o.key} onChange={() => setChoice(o.key)} />
                <h3>
                  {o.label} {plan.recommended === o.key && <span className="pill ok">Recommended</span>}
                </h3>
                <StatusPill status={o.result.status} />
                <p className="big-num">
                  <b>{o.changes.relocated.length}</b> moved · <b>{o.changes.newlyUnseated.length}</b> lost seat · <b>{o.changes.newlySeated.length}</b> newly seated
                </p>
                <p className="small">{o.summary}</p>
              </label>
            ))}
          </div>
          <p className="small muted">
            {plan.identical ? 'Both strategies gave the same plan. ' : ''}Why recommended: {plan.why} {plan.fresh ? `For comparison, re-solving from scratch would move ${plan.fresh.moved} already-seated guests.` : ''} Computed in {plan.ms} ms in this browser.
          </p>

          {chosen && (
            <div className="day-layout">
              <div className="map-col">
                <h2>After: {chosen.label}</h2>
                <FloorPlan
                  tables={plan.input.tables}
                  venue={plan.input.venue}
                  mode="view"
                  occupancy={occupancyOf({ assignment: chosen.result.assignment } as PlanVersion, plan.input.guests, input.settings.wheelchairSeats, plan.input.tables)}
                  highlight={new Set(chosen.changes.affectedTables)}
                  highlightLabel="changed in this repair"
                  ariaLabel="Plan after repair; changed tables are ringed"
                />
                <p className="small muted">Ringed tables change. {chosen.changes.affectedTables.length} of {input.tables.length} tables affected.</p>
              </div>
              <div>
                <MetricsGrid m={chosen.result.report.metrics} compact />
                {chosen.result.report.unseated.length > 0 && (
                  <div className="callout bad">
                    <b>{chosen.result.report.unseated.length} guest(s) without a seat</b> — this repair cannot be published as is.
                    <ul>{chosen.result.report.unseated.slice(0, 6).map((u) => <li key={u.guestId}>{name(u.guestId)}: {u.reason}</li>)}</ul>
                  </div>
                )}
                <div className="card staff-list" id="staff-list">
                  <h2>Staff change list</h2>
                  <table className="grid small">
                    <thead><tr><th>Guest</th><th>Was</th><th>Now</th></tr></thead>
                    <tbody>
                      {chosen.changes.relocated.map((r) => <tr key={r.guestId}><td>{name(r.guestId)}</td><td>{tname(r.from)}</td><td><b>{tname(r.to)}</b></td></tr>)}
                      {chosen.changes.newlySeated.map((r) => <tr key={r.guestId}><td>{name(r.guestId)}</td><td>new</td><td><b>{tname(r.to)}</b></td></tr>)}
                      {chosen.changes.newlyUnseated.map((r) => <tr key={r.guestId}><td>{name(r.guestId)}</td><td>{tname(r.from)}</td><td className="bad-text">no seat</td></tr>)}
                      {chosen.changes.cancelled.map((r) => <tr key={r.guestId} className="muted"><td>{name(r.guestId)}</td><td>{tname(r.from)}</td><td>cancelled</td></tr>)}
                    </tbody>
                  </table>
                  <p className="small muted">{chosen.changes.unchanged} guests keep their seat.</p>
                  <button type="button" onClick={() => (document.body.classList.add('print-staff'), window.print(), setTimeout(() => document.body.classList.remove('print-staff'), 500))}>🖨 Print change list</button>
                </div>
              </div>
            </div>
          )}

          <div className="row end sticky-actions">
            {!saved ? (
              <button
                type="button"
                className="primary big"
                disabled={!chosen || !!P.busy}
                onClick={async () => {
                  if (!chosen) return;
                  const ni = plan.input;
                  P.updateInput(() => ni);
                  const v = await P.withBusy('Saving repaired plan', () =>
                    P.saveVersionFrom(chosen.result.assignment, 'repair', { engine: 'browser', computeMs: chosen.result.meta.computeMs, basedOnVersionId: pub.id, note: incidents.map((i) => describeIncident(i, input)).join('; '), previous: pub.assignment }),
                  );
                  if (v) {
                    setSaved(v);
                    setIncidents([]);
                    P.toast('success', `Repair saved as draft version ${v.versionNo}. Guests still see version ${pub.versionNo} until you publish.`);
                  }
                }}
              >
                Approve as draft
              </button>
            ) : (
              <>
                <span>Draft version {saved.versionNo} saved — <StatusPill status={saved.status} /></span>
                <button type="button" className="primary big" disabled={saved.status !== 'FEASIBLE_COMPLETE' || !!P.busy} onClick={async () => (await P.publish(saved.id)) && (setSaved(null), setPlan(null))}>
                  Publish version {saved.versionNo}
                </button>
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}

export const _familyKey = familyKey;
