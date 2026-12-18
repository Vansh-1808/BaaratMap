import { useEffect, useState } from 'react';
import type { GuestViewData } from '../shared/invite';
import { cloudConfigured } from './lib/cloud';
import { cloudBackend, localBackend } from './lib/backend';

/**
 * Mobile guest view. The token is in the URL fragment (#/invite/…), which browsers never send to
 * servers or in Referer headers. Shows only this household's published tables.
 */
export function GuestPage({ token }: { token: string }) {
  const [state, setState] = useState<{ loading: boolean; data?: GuestViewData; error?: string }>({ loading: true });
  useEffect(() => {
    let alive = true;
    const meta = document.createElement('meta');
    meta.name = 'referrer';
    meta.content = 'no-referrer';
    document.head.appendChild(meta);
    document.title = 'Your table';
    void (async () => {
      try {
        const r = await (cloudConfigured ? cloudBackend : localBackend).guestLookup(token);
        if (!alive) return;
        if (r.ok) setState({ loading: false, data: r.data });
        else setState({ loading: false, error: r.error });
      } catch {
        if (alive) setState({ loading: false, error: 'unavailable' });
      }
    })();
    return () => {
      alive = false;
      meta.remove();
    };
  }, [token]);

  const msg: Record<string, string> = {
    invalid: 'This invitation link is not valid. Please check the link or ask the hosts for a new one.',
    expired: 'This invitation link has expired. Please ask the hosts for a new one.',
    revoked: 'This invitation link is no longer active. The hosts may have sent you a new one.',
    not_published: 'Seating has not been published yet. Please check again closer to the event.',
    rate_limited: 'Too many attempts. Please wait a minute and try again.',
    unavailable: 'We could not reach the seating service. Please try again in a moment.',
  };

  return (
    <main className="guest">
      <div className="guest-card">
        <p className="guest-brand" aria-hidden>🪔</p>
        {state.loading && <p role="status">Finding your table…</p>}
        {state.error && (
          <>
            <h1>Sorry</h1>
            <p>{msg[state.error] ?? msg.invalid}</p>
            {!cloudConfigured && <p className="small muted">(Local demo: guest links only open in the browser where they were created.)</p>}
          </>
        )}
        {state.data && <GuestCard d={state.data} />}
      </div>
    </main>
  );
}

function GuestCard({ d }: { d: GuestViewData }) {
  const tables = [...new Set(d.guests.map((g) => g.tableId).filter((x): x is string => !!x))];
  const date = d.date ? new Date(`${d.date}T00:00:00`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }) : '';
  return (
    <>
      <p className="muted">{d.eventTitle}</p>
      <h1>Namaste{d.guests.length === 1 ? `, ${d.guests[0].name.split(' ')[0]}` : ''}! 🙏</h1>
      {date && <p className="muted">{date}{d.time ? ` · ${d.time}` : ''}{d.venueName ? ` · ${d.venueName}` : ''}</p>}
      <ul className="guest-tables">
        {d.guests.map((g, k) => (
          <li key={k}>
            <span>{g.name}</span>
            <b className="table-name">{g.table ?? 'Seat to be confirmed'}</b>
          </li>
        ))}
      </ul>
      {tables.slice(0, 4).map((tid) => {
        const g = d.guests.find((x) => x.tableId === tid && x.directions);
        return g ? <p key={tid} className="directions">🧭 {g.directions}</p> : null;
      })}
      {d.guests
        .filter((g) => g.accessibleRoute)
        .map((g, k) => (
          <p key={k} className="directions">♿ {g.name}: {g.table} has a step-free route and wheelchair space. Venue staff at the entrance can guide you.</p>
        ))}
      <svg viewBox={`0 0 ${d.map.width} ${d.map.height}`} className="guest-map" role="img" aria-label={`Map: your table${tables.length > 1 ? 's are' : ' is'} highlighted`}>
        <rect width={d.map.width} height={d.map.height} className="fp-floor" />
        {d.map.stage && <rect x={d.map.stage.x} y={d.map.stage.y} width={d.map.stage.w} height={d.map.stage.h} rx={10} className="fp-stage" />}
        {d.map.stage && <text x={d.map.stage.x + d.map.stage.w / 2} y={d.map.stage.y + d.map.stage.h / 2 + 8} textAnchor="middle" className="fp-stage-label">STAGE</text>}
        {d.map.entrance && <text x={d.map.entrance.x} y={d.map.entrance.y - 12} textAnchor="middle" className="fp-entrance-label">🚪 Entrance</text>}
        {d.map.tables.map((t) => {
          const mine = tables.includes(t.id);
          return (
            <g key={t.id} transform={`translate(${t.x},${t.y})`}>
              <circle r={mine ? 54 : 40} className={mine ? 'guest-mine' : 'guest-other'} />
              {mine && <text y={8} textAnchor="middle" className="guest-mine-label">{t.name.replace('Table ', 'T')}</text>}
            </g>
          );
        })}
      </svg>
      <p className="small muted">Showing published seating version {d.versionNo}{d.publishedAt ? `, updated ${new Date(d.publishedAt).toLocaleString()}` : ''}. Reload this page for the latest.</p>
    </>
  );
}
