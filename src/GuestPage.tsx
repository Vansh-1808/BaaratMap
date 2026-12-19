import { useEffect, useState } from 'react';
import type { GuestViewData } from '../shared/invite';
import { cloudConfigured } from './lib/cloud';
import { cloudBackend, localBackend } from './lib/backend';
import { Icon } from './components/Icon';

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
      <article className="invite">
        <span className="invite-mark" aria-hidden><Icon name="diya" size={28} /></span>
        {state.loading && (
          <p role="status" className="invite-loading">
            <span className="spinner" aria-hidden /> Finding your table…
          </p>
        )}
        {state.error && (
          <>
            <h1>We couldn't open this invitation</h1>
            <p>{msg[state.error] ?? msg.invalid}</p>
            {!cloudConfigured && <p className="small muted">(Local demo: guest links only open in the browser where they were created.)</p>}
          </>
        )}
        {state.data && <GuestCard d={state.data} />}
      </article>
    </main>
  );
}

function GuestCard({ d }: { d: GuestViewData }) {
  const tables = [...new Set(d.guests.map((g) => g.tableId).filter((x): x is string => !!x))];
  const date = d.date ? new Date(`${d.date}T00:00:00`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : '';
  const single = tables.length === 1;
  const tableName = single ? d.guests.find((g) => g.tableId === tables[0])?.table : null;
  return (
    <>
      <p className="invite-kicker">You are warmly welcomed to</p>
      <h1 className="invite-title">{d.eventTitle}</h1>
      {(date || d.venueName) && (
        <p className="invite-when">
          {date && <span><Icon name="calendar" size={16} /> {date}{d.time ? ` · ${d.time}` : ''}</span>}
          {d.venueName && <span><Icon name="pin" size={16} /> {d.venueName}</span>}
        </p>
      )}
      <div className="invite-rule" aria-hidden />
      {single && tableName ? (
        <div className="invite-table">
          <span className="invite-label">Your table</span>
          <b className="table-name">{tableName}</b>
        </div>
      ) : (
        <span className="invite-label center">Your tables</span>
      )}
      <ul className="guest-tables" aria-label="Guests and tables">
        {d.guests.map((g, k) => (
          <li key={k}>
            <span>{g.name}</span>
            {single ? <span className="muted small">{g.table ? 'seated together' : 'seat to be confirmed'}</span> : <b className="table-name small-table">{g.table ?? 'To be confirmed'}</b>}
          </li>
        ))}
      </ul>
      <div className="invite-directions">
        {tables.slice(0, 4).map((tid) => {
          const g = d.guests.find((x) => x.tableId === tid && x.directions);
          return g ? (
            <p key={tid} className="directions"><Icon name="arrowRight" size={16} /> {g.directions}</p>
          ) : null;
        })}
        {d.guests
          .filter((g) => g.accessibleRoute)
          .map((g, k) => (
            <p key={k} className="directions access"><Icon name="wheelchair" size={16} /> {g.name}: {g.table} has a step-free route and wheelchair space. Staff at the entrance can guide you.</p>
          ))}
      </div>
      <svg viewBox={`0 0 ${d.map.width} ${d.map.height}`} className="guest-map" role="img" aria-label={`Venue map with your table${tables.length > 1 ? 's' : ''} highlighted`}>
        <rect width={d.map.width} height={d.map.height} className="fp-floor" />
        {d.map.stage && <rect x={d.map.stage.x} y={d.map.stage.y} width={d.map.stage.w} height={d.map.stage.h} rx={10} className="fp-stage" />}
        {d.map.stage && <text x={d.map.stage.x + d.map.stage.w / 2} y={d.map.stage.y + d.map.stage.h / 2 + 8} textAnchor="middle" className="fp-stage-label">STAGE</text>}
        {d.map.entrance && (
          <g>
            <rect x={d.map.entrance.x - 80} y={d.map.entrance.y - 36} width={160} height={34} rx={8} className="fp-entrance" />
            <text x={d.map.entrance.x} y={d.map.entrance.y - 13} textAnchor="middle" className="fp-entrance-label">Entrance</text>
          </g>
        )}
        {d.map.tables.map((t) => {
          const mine = tables.includes(t.id);
          return (
            <g key={t.id} transform={`translate(${t.x},${t.y})`}>
              <circle r={mine ? 56 : 38} className={mine ? 'guest-mine' : 'guest-other'} />
              {mine && <text y={9} textAnchor="middle" className="guest-mine-label">{t.name.replace('Table ', 'T')}</text>}
            </g>
          );
        })}
      </svg>
      <p className="invite-foot">Showing published seating version {d.versionNo}{d.publishedAt ? ` · updated ${new Date(d.publishedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` : ''}. Reload for the latest.</p>
    </>
  );
}
