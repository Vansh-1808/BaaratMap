import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import type { Planner } from '../lib/usePlanner';
import { diffAssignments, isStale, publishCheck, type PlanVersion } from '../../shared/plan';
import { csvRow } from '../../shared/csv';
import { isChairMode, parseChair, rowLabel, seatLabel, seatsOf } from '../../shared/chairs';
import { seatUnitsOf } from '../../shared/units';
import { Modal, StatusPill, Empty } from '../components/common';
import { Icon } from '../components/Icon';
import { StepHeader, StepFooter, Section } from '../components/Layout';
import { FloorPlan } from '../components/FloorPlan';
import { download } from '../lib/download';
import { persistOptIn } from '../lib/localRepo';
import { occupancyOf } from './SeatingStep';

export const inviteUrl = (token: string) => `${location.origin}${location.pathname}#/invite/${token}`;

export function exportRosterCsv(title: string, v: PlanVersion, staffFields: boolean) {
  const byId = new Map(v.input.guests.map((g) => [g.id, g]));
  const state = v.state === 'published' ? 'PUBLISHED' : 'DRAFT';
  if (isChairMode(v.input)) {
    const rows = [csvRow(['event', 'version', 'plan_state', 'plan_status', 'row', 'chair', 'seat', 'guest', 'family', 'seat_units', ...(staffFields ? ['needs'] : [])])];
    const line = (gid: string, sid?: string) => {
      const g = byId.get(gid);
      const p = sid ? parseChair(sid) : null;
      if (g) rows.push(csvRow([title, v.versionNo, state, v.status, p ? rowLabel(p.row) : '', p ? p.col + 1 : '', sid ? sid.slice(2) : 'UNSEATED', g.name, g.family, seatUnitsOf(g, v.input.settings), ...(staffFields ? [g.tags.filter((x) => x === 'wheelchair' || x === 'elder').join(';')] : [])]));
    };
    const key = (sid: string) => parseChair(sid)!.row * 1000 + parseChair(sid)!.col;
    for (const [gid, sid] of Object.entries(v.assignment).filter(([, s]) => parseChair(s)).sort((a, b) => key(a[1]) - key(b[1]))) line(gid, sid);
    for (const u of v.report.unseated) line(u.guestId);
    return download(`baaratmap-seating-v${v.versionNo}-${state}.csv`, rows.join('\n'), 'text/csv');
  }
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
  download(`baaratmap-seating-v${v.versionNo}-${state}.csv`, lines.join('\n'), 'text/csv');
}

export function PublishStep({ P, next, back }: { P: Planner; next: () => void; back: () => void }) {
  const ev = P.event!;
  const latest = P.latest;
  const pub = P.published;
  const [confirmV, setConfirmV] = useState<PlanVersion | null>(null);
  const [compare, setCompare] = useState<PlanVersion | null>(null);
  const [printV, setPrintV] = useState<PlanVersion | null>(null);
  const [tokens, setTokens] = useState<Array<{ token: string; householdLabel: string; guestIds: string[] }>>([]);
  const [qr, setQr] = useState<Record<string, string>>({});
  const [staff, setStaff] = useState(false);
  // links open the live plan, so they follow its seating type even after the venue is switched
  const linkChairs = isChairMode((pub ?? ev).input);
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
      <StepHeader
        id="h-publish"
        title="Publish & share"
        sub="Publishing makes a plan the one guests see. Only complete plans that pass the safety check can be published — and the server checks again."
        actions={
          latest && gate?.ok && latest.state !== 'published' ? (
            <button type="button" className="primary" disabled={!!P.busy} onClick={() => setConfirmV(latest)}>
              <Icon name="send" /> Publish version {latest.versionNo}
            </button>
          ) : pub ? (
            <button type="button" className="primary" onClick={next}>
              Wedding-day command centre <Icon name="chevronRight" />
            </button>
          ) : undefined
        }
      />
      {!latest && (
        <Empty>
          <Icon name="send" size={28} />
          <h2>Nothing to publish yet</h2>
          <p>Generate a seating plan first.</p>
          <button type="button" className="primary" onClick={back}>Go to seating</button>
        </Empty>
      )}
      <div className="publish-grid">
      {latest && gate && (
        <div className="card publish-gate">
          <div className="card-head">
            <h2>Version {latest.versionNo}</h2>
            <StatusPill status={latest.status} stale={isStale(ev, latest)} />
            {latest.state === 'published' && <span className="pill ok">Live</span>}
          </div>
          {gate.ok ? (
            latest.state === 'published' ? (
              <p className="ok-text"><Icon name="check" /> This version is live. Guest links show it now.</p>
            ) : (
              <p className="ok-text"><Icon name="check" /> Ready: all {gate.report.metrics.attending} guests are seated and every mandatory rule holds.</p>
            )
          ) : (
            <div className="callout bad">
              <b>Cannot publish yet:</b>
              <ul>{gate.reasons.map((r, k) => <li key={k}>{r}</li>)}</ul>
            </div>
          )}
          {latest.state !== 'published' && (
            <button type="button" className="primary" disabled={!gate.ok || !!P.busy} onClick={() => setConfirmV(latest)}>
              Publish version {latest.versionNo}
            </button>
          )}
          <div className="export-row">
            <span className="muted small">Export</span>
            <button type="button" className="ghost small" onClick={() => exportRosterCsv(ev.title, latest, staff)}><Icon name="download" size={16} /> CSV roster</button>
            <button type="button" className="ghost small" onClick={() => setPrintV(latest)}><Icon name="print" size={16} /> Print roster</button>
          </div>
          <label className="check small">
            <input type="checkbox" checked={staff} onChange={(e) => setStaff(e.target.checked)} /> Include staff-only notes (elder / wheelchair) in exports
          </label>
        </div>
      )}

      <div className="card links-card">
        <div className="card-head"><h2>Guest links & QR codes</h2></div>
        {!pub ? (
          <p className="muted">Publish a plan first. Then each household gets a private link and QR code showing only their own {linkChairs ? 'chairs' : 'table'}.</p>
        ) : (
          <>
            <p className="small">
              Each household gets a private link that shows only their own {linkChairs ? 'chairs' : 'table'}. Links are shown once — print or send them now. Creating new links turns off the old ones.
              {P.backend.mode === 'local' && <span className="warn-text"> Local demo: links open only in this browser{!ev.synthetic && !persistOptIn.get() ? ', and only while this wedding is kept in it' : ''}. To send links to guests, sign in to AWS and publish from there.</span>}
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
              <button type="button" className="ghost" disabled={!!P.busy} onClick={() => P.withBusy('Revoking', async () => P.toast('success', `${await P.backend.revokeInvitations({ eventId: ev.id })} link(s) revoked.`)).then(() => setTokens([]))}>
                Revoke all links
              </button>
              {tokens.length > 0 && (
                <>
                  <button type="button" className="ghost small" onClick={() => download('baaratmap-guest-links.csv', [csvRow(['household', 'guests', 'link']), ...tokens.map((t) => csvRow([t.householdLabel, t.guestIds.length, inviteUrl(t.token)]))].join('\n'), 'text/csv')}>
                    <Icon name="download" size={16} /> Links CSV
                  </button>
                  <button
                    type="button"
                    className="ghost small"
                    onClick={() => {
                      document.body.classList.add('print-qr');
                      window.print();
                      setTimeout(() => document.body.classList.remove('print-qr'), 500);
                    }}
                  >
                    <Icon name="print" size={16} /> Print QR cards
                  </button>
                </>
              )}
            </div>
            {tokens.length > 0 && (
              <>
              {tokens.length > 120 && <p className="small muted">Showing the first 120 of {tokens.length}. The Links CSV and the printed cards have all of them.</p>}
              <div className="qr-grid" aria-label="Guest QR cards">
                {tokens.slice(0, 120).map((t) => (
                  <figure key={t.token} className="qr-card">
                    {qr[t.token] ? <img src={qr[t.token]} alt={`QR code for ${t.householdLabel}`} width={140} height={140} /> : <div className="qr-ph" />}
                    <figcaption>
                      <b>{t.householdLabel}</b>
                      <span className="small">{t.guestIds.length} guest(s) · scan to find your {linkChairs ? 'chairs' : 'table'}</span>
                      <a href={inviteUrl(t.token)} target="_blank" rel="noopener noreferrer" className="small">Open link</a>
                    </figcaption>
                  </figure>
                ))}
              </div>
              </>
            )}
          </>
        )}
      </div>

      </div>

      <Section title="Version history" count={P.versions.length}>
        <p className="small muted">Versions are never overwritten. Rolling back restores an older plan (with its guest list, venue and rules) as a <b>new</b> draft.{P.olderVersions > 0 && ` ${P.olderVersions} older version${P.olderVersions === 1 ? ' is' : 's are'} stored but not listed, to keep this wedding quick to open.`}</p>
        <div className="table-wrap">
        <table className="grid">
          <thead>
            <tr><th>#</th><th>Created</th><th>How</th><th className="hide-sm">Engine</th><th>Seated</th><th className="hide-sm">Status</th><th>State</th><th><span className="sr-only">Actions</span></th></tr>
          </thead>
          <tbody>
            {[...P.versions].reverse().map((v) => (
              <tr key={v.id}>
                <td>{v.versionNo}</td>
                <td>{new Date(v.createdAt).toLocaleString()}</td>
                <td>{v.origin}{v.note ? <div className="small muted">{v.note}</div> : null}</td>
                <td className="hide-sm">{v.engine === 'aws-lambda' ? 'AWS Lambda' : v.engine}</td>
                <td>{v.report.metrics.assigned}/{v.report.metrics.attending}</td>
                <td className="hide-sm"><StatusPill status={v.status} /></td>
                <td>{v.state === 'published' ? <span className="pill ok">Live</span> : v.state}</td>
                <td className="row">
                  {pub && v.id !== pub.id && <button type="button" className="ghost small" onClick={() => setCompare(v)}>Compare</button>}
                  {v.id !== latest?.id && <button type="button" className="ghost small" onClick={() => confirm(`Restore version ${v.versionNo} as a new draft? The live version stays live until you publish.`) && P.rollback(v.id)}>Roll back</button>}
                  <button type="button" className="ghost small" onClick={() => exportRosterCsv(ev.title, v, staff)} aria-label={`Download CSV for version ${v.versionNo}`}><Icon name="download" size={16} /></button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </Section>
      <StepFooter back={back} next={pub ? next : undefined} nextLabel="Wedding day" />

      {confirmV && (
        <Modal title={`Publish version ${confirmV.versionNo}?`} onClose={() => setConfirmV(null)}>
          <p>Guests with links will see these {isChairMode(confirmV.input) ? 'chairs' : 'tables'}{pub ? ` instead of version ${pub.versionNo}` : ''}. The server validates the plan again before accepting it.</p>
          {pub && <ChangeSummary a={pub} b={confirmV} />}
          <div className="row end">
            <button type="button" className="ghost" onClick={() => setConfirmV(null)}>Cancel</button>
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
              <figcaption><b>{t.householdLabel}</b><br />{ev.title}<br />Scan to find your {linkChairs ? 'chairs' : 'table'}</figcaption>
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
  const tables = [...b.input.tables, ...a.input.tables];
  const tname = { get: (id: string) => seatLabel(id, tables) };
  const switched = isChairMode(a.input) !== isChairMode(b.input);
  return (
    <div>
      {switched && <p className="warn-text">One version seats guests at tables and the other in chairs, so every seat is different.</p>}
      <p>
        <b>{cs.unchanged}</b> unchanged · <b>{cs.relocated.length}</b> moved · <b>{cs.newlySeated.length}</b> newly seated · <b>{cs.cancelled.length}</b> cancelled · <b>{cs.newlyUnseated.length}</b> lost their seat · {switched ? 'seats' : isChairMode(b.input) ? 'chairs' : 'tables'} affected: {cs.affectedTables.length}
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
  const chairMode = isChairMode(v.input);
  const seats = seatsOf(v.input);
  const occ = occupancyOf(v, v.input.guests, v.input.settings.wheelchairSeats, seats);
  const rows = chairMode ? Array.from({ length: v.input.seating!.chairs!.rows }, (_, r) => Object.entries(v.assignment).filter(([, s]) => parseChair(s)?.row === r).sort((x, y) => parseChair(x[1])!.col - parseChair(y[1])!.col)) : [];
  return (
    <div className="print-only roster">
      <header>
        <h1>{title}</h1>
        <p>{meta} · Version {v.versionNo} · <b>{v.state === 'published' ? 'PUBLISHED' : 'DRAFT — NOT FINAL'}</b> · {v.status === 'FEASIBLE_COMPLETE' ? 'complete' : 'INCOMPLETE'} · printed {new Date().toLocaleString()} · BaaratMap</p>
      </header>
      <div className="print-map">
        <FloorPlan tables={seats} venue={v.input.venue} mode="view" occupancy={occ} showRadius={false} />
      </div>
      <div className="roster-tables">
        {rows.map((gs, r) =>
          gs.length ? (
            <section key={r}>
              <h2>Row {rowLabel(r)} ({gs.length})</h2>
              <ul>{gs.map(([gid, s]) => <li key={gid}>{s.slice(2)} · {byId.get(gid)?.name}</li>)}</ul>
            </section>
          ) : null,
        )}
        {!chairMode && v.input.tables.filter((t) => t.active !== false).map((t) => {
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
