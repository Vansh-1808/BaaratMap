import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Guest, Metrics, PlanStatus } from '../../shared/types';
import { useCloudStatus, healthCheck, cloudConfigured } from '../lib/cloud';
import { Icon } from './Icon';

export const STATUS_LABEL: Record<PlanStatus, string> = {
  FEASIBLE_COMPLETE: 'Complete & valid',
  FEASIBLE_INCOMPLETE: 'Valid but incomplete',
  NO_FEASIBLE_PLAN_FOUND: 'No valid plan found',
  INVALID_INPUT: 'Invalid',
  TIMEOUT: 'Stopped at time limit',
};

export function StatusPill({ status, stale }: { status: PlanStatus; stale?: boolean }) {
  if (stale) return <span className="pill warn">⚠ Out of date</span>;
  const cls = status === 'FEASIBLE_COMPLETE' ? 'ok' : status === 'FEASIBLE_INCOMPLETE' || status === 'TIMEOUT' ? 'warn' : 'bad';
  return <span className={`pill ${cls}`}>{status === 'FEASIBLE_COMPLETE' ? '✓ ' : '⚠ '}{STATUS_LABEL[status]}</span>;
}

export function CloudBadge() {
  const s = useCloudStatus();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => wrap.current && !wrap.current.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  const label: Record<typeof s.state, string> = {
    local: 'Local demo · browser only',
    configured: 'AWS ready · sign in',
    'signed-in': 'Signed in',
    'cloud-ok': 'Connected to AWS',
    fallback: 'AWS failed · using browser',
    unavailable: 'AWS unavailable',
  };
  return (
    <div className="cloud-badge-wrap" ref={wrap}>
      <button type="button" className={`cloud-badge ${s.state}`} aria-expanded={open} aria-label={`Backend status: ${label[s.state]}`} onClick={() => setOpen((o) => !o)}>
        <span className="dot" aria-hidden /> {label[s.state]}
      </button>
      {open && (
        <div className="cloud-pop" role="dialog" aria-label="Backend status">
          <p>{s.detail}</p>
          {s.user && <p>Signed in as <b>{s.user}</b></p>}
          {s.correlationId && <p className="mono">Request id: {s.correlationId}</p>}
          {s.serverMs !== undefined && <p>Server time: {s.serverMs} ms · Round trip: {s.roundTripMs} ms</p>}
          {s.at && <p className="muted">Updated {new Date(s.at).toLocaleTimeString()}</p>}
          {cloudConfigured && s.state !== 'configured' && (
            <button type="button" onClick={() => void healthCheck()}>Run health check</button>
          )}
          {!cloudConfigured && <p className="muted">Deploy the Amplify backend (see README) to use Cognito, Lambda, DynamoDB and Bedrock.</p>}
        </div>
      )}
    </div>
  );
}

export function GuestPicker({ guests, value, onChange, candidates, label, autoFocus }: { guests: Guest[]; value: string | null; onChange: (id: string) => void; candidates?: string[]; label: string; autoFocus?: boolean }) {
  const id = useId();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const byId = useMemo(() => new Map(guests.map((g) => [g.id, g])), [guests]);
  const list = useMemo(() => {
    const ql = q.trim().toLowerCase();
    const cand = (candidates ?? []).map((c) => byId.get(c)).filter((g): g is Guest => !!g);
    const pool = ql ? guests.filter((g) => `${g.name} ${g.family}`.toLowerCase().includes(ql)) : cand.length ? cand : guests;
    return pool.slice(0, 30);
  }, [q, guests, candidates, byId]);
  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  const sel = value ? byId.get(value) : undefined;
  return (
    <div className="picker" ref={ref}>
      <label htmlFor={id} className="sr-only">{label}</label>
      <input
        id={id}
        autoFocus={autoFocus}
        role="combobox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        placeholder={sel ? `${sel.name} (${sel.family})` : 'Search guests…'}
        value={q}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
      />
      {open && (
        <ul id={`${id}-list`} role="listbox" className="picker-list">
          {list.map((g) => (
            <li key={g.id} role="option" aria-selected={g.id === value}>
              <button
                type="button"
                onClick={() => {
                  onChange(g.id);
                  setQ('');
                  setOpen(false);
                }}
              >
                <b>{g.name}</b> <span className="muted">{g.family}</span> {g.tags.includes('elder') ? '· elder' : ''}
              </button>
            </li>
          ))}
          {!list.length && <li className="muted pad">No match</li>}
        </ul>
      )}
    </div>
  );
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('button, input, select, textarea')?.focus();
    const h = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => {
      window.removeEventListener('keydown', h);
      prev?.focus();
    };
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <header>
          <h2>{title}</h2>
          <button type="button" className="icon" onClick={onClose} aria-label="Close"><Icon name="x" /></button>
        </header>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : 'N/A');

export function MetricsGrid({ m, compact, chair }: { m: Metrics; compact?: boolean; chair?: boolean }) {
  const items: Array<{ k: string; v: string; sub?: string; tone?: 'ok' | 'warn' | 'bad' }> = [
    { k: 'Seated', v: `${m.assigned}/${m.attending}`, sub: pct(m.assigned, m.attending), tone: m.unseated ? 'bad' : 'ok' },
    { k: chair ? 'Chairs' : 'Seat units', v: `${m.seatUnitsUsed}/${m.seatUnitsAvailable}`, sub: 'used / available' },
    { k: chair ? 'Wheelchair users in verified spaces' : 'Wheelchair users at verified access', v: m.wheelchair.total ? `${m.wheelchair.compliant}/${m.wheelchair.total}` : 'N/A', sub: m.wheelchair.unseated ? `${m.wheelchair.unseated} unseated` : undefined, tone: !m.wheelchair.total ? undefined : m.wheelchair.compliant < m.wheelchair.total ? 'bad' : 'ok' },
    { k: 'Elders in warm zones', v: m.elders.total ? `${m.elders.warm}/${m.elders.total}` : 'N/A', sub: `${m.elders.normal} normal · ${m.elders.draughty} draughty${m.elders.unseated ? ` · ${m.elders.unseated} unseated` : ''}`, tone: m.elders.draughty ? 'warn' : 'ok' },
    { k: 'Families fully together', v: m.families.total ? `${m.families.together}/${m.families.total}` : 'N/A', sub: `${chair ? 'in touching chairs' : `${m.families.unavoidableSplit} too big for one table`} · ${m.families.intentionallySeparated} split by a rule` },
    { k: 'Mandatory rules met', v: m.constraints.hardTotal ? `${m.constraints.hardMet}/${m.constraints.hardTotal}` : 'N/A', tone: !m.constraints.hardTotal ? undefined : m.constraints.hardMet < m.constraints.hardTotal ? 'bad' : 'ok' },
    { k: 'Preferences met', v: m.constraints.softTotal ? `${m.constraints.softMet}/${m.constraints.softTotal}` : 'N/A' },
  ];
  if (m.stability)
    items.push({ k: chair ? 'Kept their chair' : 'Kept their table', v: m.stability.retentionRate === null ? 'N/A' : `${(m.stability.retentionRate * 100).toFixed(1)}%`, sub: `${m.stability.relocated} moved · ${m.stability.newArrivals} new · ${m.stability.cancelled} cancelled` });
  return (
    <dl className={`metrics ${compact ? 'compact' : ''}`}>
      {items.map((i) => (
        <div key={i.k} className={`metric ${i.tone ?? ''}`}>
          <dt>{i.k}</dt>
          <dd>
            {i.v}
            {i.sub && <small>{i.sub}</small>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}
