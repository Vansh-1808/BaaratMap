import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import type { Planner } from '../lib/usePlanner';
import { diffAssignments, isStale, publishCheck, type PlanVersion } from '../../shared/plan';
import { csvRow } from '../../shared/csv';
import { seatUnitsOf } from '../../shared/units';
import { Modal, StatusPill } from '../components/common';
import { FloorPlan } from '../components/FloorPlan';
import { download } from '../lib/download';
import { occupancyOf } from './SeatingStep';

export const inviteUrl = (token: string) => `${location.origin}${location.pathname}#/invite/${token}`;

export function exportRosterCsv(title: string, v: PlanVersion, staffFields: boolean) {
  const byId = new Map(v.input.guests.map((g) => [g.id, g]));
  const state = v.state === 'published' ? 'PUBLISHED' : 'DRAFT';
  const lines = [csvRow(['event', 'version', 'plan_state', 'plan_status', 'table_id', 'table', 'guest', 'family', 'seat_units', ...(staffFields ? ['needs'] : [])])];
  const tables = [...v.input.tables].sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  for (const t of tables) {
    const gs = Object.entries(v.assignment).filter(([, tid]) => tid === t.id).map(([gid]) => byId.get(gid)!).filter(Boolean).sort((a, b) => a.family.localeCompare(b.family));
    for (const g of gs) lines.push(csvRow([title, v.versionNo, state, v.status, t.id, t.name, g.name, g.family, seatUnitsOf(g, v.input.settings), ...(staffFields ? [g.tags.filter((x) => x === 'wheelchair' || x === 'elder').join(';')] : [])]));
  }
  for (const u of v.report.unseated) {
    const g = byId.get(u.guestId);
    if (g) lines.push(csvRow([title, v.versionNo, state, v.status, '', 'UNSEATED', g.name, g.family, seatUnitsOf(g, v.input.settings), ...(staffFields ? [''] : [])]));
  }
  download(`seating-v${v.versionNo}-${state}.csv`, lines.join('\n'), 'text/csv');
}

export function PublishStep({ P, next }: { P: Planner; next: () => void }) {
  const ev = P.event!;
  const latest = P.latest;
  const pub = P.published;
  const [confirmV, setConfirmV] = useState<PlanVersion | null>(null);
  const [compare, setCompare] = useState<PlanVersion | null>(null);
  const [printV, setPrintV] = useState<PlanVersion | null>(null);
  const [tokens, setTokens] = useState<Array<{ token: string; householdLabel: string; guestIds: string[] }>>([]);
  const [qr, setQr] = useState<Record<string, string>>({});
  const [staff, setStaff] = useState(false);
  const gate = useMemo(() => (latest ? publishCheck(ev, latest) : null), [ev, latest]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const out: Record<string, string> = {};
      for (const t of tokens) out[t.token] = await QRCode.toDataURL(inviteUrl(t.token), { margin: 1, width: 180, errorCorrectionLevel: 'M' });
      if (alive) setQr(out);
    })();
    return () => {
      alive = false;
    };
  }, [tokens]);

  useEffect(() => {
    if (!printV) return;
    const t = setTimeout(() => {
      window.print();
      setPrintV(null);
    }, 300);
    return () => clearTimeout(t);
  }, [printV]);

  return (
    <section className="step" aria-labelledby="h-publish">
      <div className="step-head">
        <div>
          <h1 id="h-publish">5 · Publish & share</h1>
          <p className="muted">Publishing makes a plan the live version that guest links show. Only complete, current plans that pass the independent validator can be published; the server re-checks before accepting.</p>
        </div>
        <button type="button" onClick={next} disabled={!pub}>Wedding-day command centre →</button>
      </div>

      {latest && gate && (
        <div className="card publish-gate">
          <div className="row">
            <h2>Latest: version {latest.versionNo}</h2>
            <StatusPill status={latest.status} stale={isStale(ev, latest)} />
            {latest.state === 'published' && <span className="pill ok">Live</span>}
          </div>
          {gate.ok ? (
            latest.state === 'published' ? (
              <p>This version is live.</p>
            ) : (
              <p>✓ Ready to publish: all {gate.report.metrics.attending} attending guests are seated and every mandatory rule holds.</p>
            )
          ) : (
            <div className="callout bad">
              <b>Cannot publish yet:</b>
              <ul>{gate.reasons.map((r, k) => <li key={k}>{r}</li>)}</ul>
            </div>
          )}
          <div className="row">
            <button type="button" className="primary" disabled={!gate.ok || latest.state === 'published' || !!P.busy} onClick={() => setConfirmV(latest)}>
              Publish version {latest.versionNo}
            </button>
            <button type="button" onClick={() => exportRosterCsv(ev.title, latest, staff)}>⬇ CSV roster</button>
            <button type="button" onClick={() => setPrintV(latest)}>🖨 Print roster</button>
            <label className="check small">
              <input type="checkbox" checked={staff} onChange={(e) => setStaff(e.target.checked)} /> Include staff-only needs column (elder / wheelchair)
            </label>
          </div>
        </div>
      )}
      {!latest && <div className="empty">Generate a seating plan first.</div>}

      <div className="card">
        <h2>Guest links & QR codes</h2>
        {!pub ? (
          <p className="muted">Publish a plan first. Each household gets a private link; guests only see their own household’s tables from the published version.</p>
        ) : (
          <>
            <p className="small">
              One link per household, with a 256-bit random token. Only a hash of each token is stored, so <b>links are shown once</b> — print or send them now. Creating new links revokes the old ones.
              {P.backend.mode === 'local' && <b className="warn-text"> Local demo: links only open in this browser. Deploy the AWS backend for guests’ phones.</b>}
            </p>
            <div className="row">
              <button
                type="button"
                className="primary"
                disabled={!!P.busy}
                onClick={() =>
                  P.withBusy('Creating guest links', async () => {
                    const t = await P.backend.createInvitations({ eventId: ev.id, days: 30 });
                    setTokens(t);
                    P.toast('success', `${t.length} household links created (valid 30 days).`);
                  })
                }
              >
                {tokens.length ? 'Create new links' : 'Create guest links'}
              </button>
              <button type="button" disabled={!!P.busy} onClick={() => P.withBusy('Revoking', async () => P.toast('success', `${await P.backend.revokeInvitations({ eventId: ev.id })} link(s) revoked.`)).then(() => setTokens([]))}>
                Revoke all links
              </button>
              {tokens.length > 0 && (
                <>
                  <button type="button" onClick={() => download('guest-links.csv', [csvRow(['household', 'guests', 'link']), ...tokens.map((t) => csvRow([t.householdLabel, t.guestIds.length, inviteUrl(t.token)]))].join('\n'), 'text/csv')}>
                    ⬇ Links CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      document.body.classList.add('print-qr');
                      window.print();
                      setTimeout(() => document.body.classList.remove('print-qr'), 500);
                    }}
                  >
                    🖨 Print QR cards
                  </button>
                </>
              )}
            </div>
            {tokens.length > 0 && (
              <div className="qr-grid" aria-label="Guest QR cards">
                {tokens.slice(0, 120).map((t) => (
                  <figure key={t.token} className="qr-card">
                    {qr[t.token] ? <img src={qr[t.token]} alt={`QR code for ${t.householdLabel}`} width={140} height={140} /> : <div className="qr-ph" />}
                    <figcaption>
                      <b>{t.householdLabel}</b>
                      <span className="small">{t.guestIds.length} guest(s) · scan to find your table</span>
                      <a href={inviteUrl(t.token)} target="_blank" rel="noopener noreferrer" className="small">Open link</a>
                    </figcaption>
                  </figure>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      <div className="card">
        <h2>Version history</h2>
        <p className="small muted">Versions are never overwritten. Rolling back restores an older plan (and its guest list/venue/rules) as a <b>new</b> draft.</p>
        <table className="grid">
          <thead>
            <tr><th>#</th><th>Created</th><th>How</th><th>Engine</th><th>Seated</th><th>Status</th><th>State</th><th><span className="sr-only">Actions</span></th></tr>
          </thead>
          <tbody>
            {[...P.versions].reverse().map((v) => (
              <tr key={v.id}>
                <td>{v.versionNo}</td>
                <td>{new Date(v.createdAt).toLocaleString()}</td>
                <td>{v.origin}{v.note ? <div className="small muted">{v.note}</div> : null}</td>
                <td>{v.engine === 'aws-lambda' ? 'AWS Lambda' : v.engine}</td>
                <td>{v.report.metrics.assigned}/{v.report.metrics.attending}</td>
                <td><StatusPill status={v.status} /></td>
                <td>{v.state === 'published' ? <span className="pill ok">Live</span> : v.state}</td>
                <td className="row">
                  {pub && v.id !== pub.id && <button type="button" onClick={() => setCompare(v)}>Compare</button>}
                  {v.id !== latest?.id && <button type="button" onClick={() => confirm(`Restore version ${v.versionNo} as a new draft? The live version stays live until you publish.`) && P.rollback(v.id)}>Roll back</button>}
                  <button type="button" onClick={() => exportRosterCsv(ev.title, v, staff)}>CSV</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {confirmV && (
        <Modal title={`Publish version ${confirmV.versionNo}?`} onClose={() => setConfirmV(null)}>
          <p>Guests with links will see these tables{pub ? ` instead of version ${pub.versionNo}` : ''}. The server validates the plan again before accepting it.</p>
          {pub && <ChangeSummary a={pub} b={confirmV} />}
          <div className="row end">
            <button type="button" onClick={() => setConfirmV(null)}>Cancel</button>
            <button type="button" className="primary" onClick={async () => (await P.publish(confirmV.id), setConfirmV(null))}>Publish</button>
          </div>
        </Modal>
      )}
      {compare && pub && (
        <Modal title={`Version ${compare.versionNo} vs live version ${pub.versionNo}`} onClose={() => setCompare(null)} wide>
          <ChangeSummary a={pub} b={compare} list />
        </Modal>
      )}
      {printV && <PrintRoster title={ev.title} v={printV} meta={`${ev.venueName} · ${ev.date} ${ev.time}`} />}
      {tokens.length > 0 && (
        <div className="print-only qr-print">
          {tokens.map((t) => (
            <figure key={t.token} className="qr-card">
              {qr[t.token] && <img src={qr[t.token]} alt="" width={150} height={150} />}
              <figcaption><b>{t.householdLabel}</b><br />{ev.title}<br />Scan to find your table</figcaption>
            </figure>
          ))}
        </div>
      )}
    </section>
  );
}

export function ChangeSummary({ a, b, list }: { a: PlanVersion; b: PlanVersion; list?: boolean }) {
  const cs = diffAssignments(a.assignment, b.assignment, b.input.guests, b.input.settings.includeMaybe);
  const name = new Map([...a.input.guests, ...b.input.guests].map((g) => [g.id, g.name]));
  const tname = new Map([...a.input.tables, ...b.input.tables].map((t) => [t.id, t.name]));
  return (
    <div>
      <p>
        <b>{cs.unchanged}</b> unchanged · <b>{cs.relocated.length}</b> moved · <b>{cs.newlySeated.length}</b> newly seated · <b>{cs.cancelled.length}</b> cancelled · <b>{cs.newlyUnseated.length}</b> lost their seat · tables affected: {cs.affectedTables.length}
      </p>
      {list && (
        <table className="grid small">
          <thead><tr><th>Guest</th><th>Before</th><th>After</th></tr></thead>
          <tbody>
            {cs.relocated.map((r) => <tr key={r.guestId}><td>{name.get(r.guestId)}</td><td>{tname.get(r.from)}</td><td>{tname.get(r.to)}</td></tr>)}
            {cs.newlySeated.map((r) => <tr key={r.guestId}><td>{name.get(r.guestId)}</td><td>—</td><td>{tname.get(r.to)}</td></tr>)}
            {cs.newlyUnseated.map((r) => <tr key={r.guestId}><td>{name.get(r.guestId)}</td><td>{tname.get(r.from)}</td><td>UNSEATED</td></tr>)}
          </tbody>
        </table>
      )}
    </div>
  );
}

export function PrintRoster({ title, v, meta }: { title: string; v: PlanVersion; meta: string }) {
  const byId = new Map(v.input.guests.map((g) => [g.id, g]));
  const occ = occupancyOf(v, v.input.guests, v.input.settings.wheelchairSeats, v.input.tables);
  return (
    <div className="print-only roster">
      <header>
        <h1>{title}</h1>
        <p>{meta} · Version {v.versionNo} · <b>{v.state === 'published' ? 'PUBLISHED' : 'DRAFT — NOT FINAL'}</b> · {v.status === 'FEASIBLE_COMPLETE' ? 'complete' : 'INCOMPLETE'} · printed {new Date().toLocaleString()}</p>
      </header>
      <div className="print-map">
        <FloorPlan tables={v.input.tables} venue={v.input.venue} mode="view" occupancy={occ} showRadius={false} />
      </div>
      <div className="roster-tables">
        {v.input.tables.filter((t) => t.active !== false).map((t) => {
          const gs = Object.entries(v.assignment).filter(([, tid]) => tid === t.id).map(([gid]) => byId.get(gid)!).filter(Boolean);
          return (
            <section key={t.id}>
              <h2>{t.name} ({gs.length})</h2>
              <ol>{gs.map((g) => <li key={g.id}>{g.name}</li>)}</ol>
            </section>
          );
        })}
      </div>
    </div>
  );
}
