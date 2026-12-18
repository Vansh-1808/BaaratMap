import { useMemo, useState } from 'react';
import type { Planner } from '../lib/usePlanner';
import type { Constraint, Guest, Priority } from '../../shared/types';
import { priorityOf } from '../../shared/types';
import { draftStatus, draftToConstraints, draftsFromStructured, parseRuleDrafts, buildDraft, type DraftParse, type DraftType, type RuleDraft } from '../../shared/rules';
import { pairKey } from '../../shared/units';
import { GuestPicker } from '../components/common';
import { cloudParseRaw, setStatus } from '../lib/cloud';
import { SAMPLE_WISHES } from '../lib/sample';

const TYPE_LABEL: Record<DraftType | 'pin', string> = { apart: 'Keep apart', together: 'Seat together', warm: 'Warm seat', nearStage: 'Near the stage', pin: 'Locked to table' };

export function RulesStep({ P, next, useCloud }: { P: Planner; next: () => void; useCloud: boolean }) {
  const input = P.event!.input;
  const attending = useMemo(() => input.guests.filter((g) => g.rsvp !== 'no'), [input.guests]);
  const byId = useMemo(() => new Map(input.guests.map((g) => [g.id, g])), [input.guests]);
  const [text, setText] = useState(P.event!.synthetic ? SAMPLE_WISHES : '');
  const [parse, setParse] = useState<(DraftParse & { ms: number; note?: string; correlationId?: string }) | null>(null);
  const [drafts, setDrafts] = useState<RuleDraft[]>([]);
  const [confirmHard, setConfirmHard] = useState<Record<string, boolean>>({});

  async function read() {
    await P.withBusy('Reading wishes', async () => {
      const t0 = performance.now();
      if (useCloud) {
        try {
          const r = await cloudParseRaw(text);
          if (r.ok) {
            const d = draftsFromStructured(r.structured, input.guests);
            if (d) {
              setStatus({ state: 'cloud-ok', detail: `Rules read by Amazon Bedrock (${r.modelId ?? 'Nova Lite'}), ${r.serverMs} ms`, correlationId: r.correlationId, serverMs: r.serverMs, roundTripMs: r.roundTripMs });
              setParse({ ...d, ms: r.roundTripMs, correlationId: r.correlationId });
              setDrafts(d.drafts);
              return;
            }
          }
          const off = parseRuleDrafts(text, input.guests);
          setStatus({ state: 'fallback', detail: `Bedrock could not read the rules (${r.reason ?? 'invalid response'}); used the built-in parser.` });
          setParse({ ...off, ms: Math.round(performance.now() - t0), note: `Bedrock unavailable (${r.reason ?? 'invalid response'}) — read with the built-in parser instead.` });
          setDrafts(off.drafts);
          return;
        } catch (e) {
          const off = parseRuleDrafts(text, input.guests);
          setStatus({ state: 'fallback', detail: `Bedrock call failed (${(e as Error).message}); used the built-in parser.` });
          setParse({ ...off, ms: Math.round(performance.now() - t0), note: 'Bedrock call failed — read with the built-in parser instead.' });
          setDrafts(off.drafts);
          return;
        }
      }
      const off = parseRuleDrafts(text, input.guests);
      setParse({ ...off, ms: Math.round(performance.now() - t0) });
      setDrafts(off.drafts);
    });
  }

  const existing = new Set(input.constraints.map(pairKey));
  const approve = (d: RuleDraft) => {
    const cs = draftToConstraints(d).filter((c) => !existing.has(pairKey(c)));
    if (!cs.length) P.toast('info', 'That rule already exists.');
    else P.updateInput((i) => ({ ...i, constraints: [...i.constraints, ...cs] }));
    setDrafts((ds) => ds.filter((x) => x.id !== d.id));
  };
  const patch = (id: string, fn: (d: RuleDraft) => RuleDraft) => setDrafts((ds) => ds.map((d) => (d.id === id ? fn(d) : d)));

  return (
    <section className="step" aria-labelledby="h-rules">
      <div className="step-head">
        <div>
          <h1 id="h-rules">3 · Rules</h1>
          <p className="muted">Write wishes the way the family says them — English or Hinglish. Each becomes a <b>draft</b> you approve. Names are matched to your guest list here in the browser; if a name could mean several people you choose. <b>Mandatory</b> rules must hold for a plan to publish; <b>preferences</b> are best-effort.</p>
        </div>
        <button type="button" className="primary" onClick={next}>Continue to seating →</button>
      </div>

      <div className="rules-layout">
        <div>
          <div className="card">
            <label htmlFor="wishes"><b>Wishes</b> <span className="muted small">(one per line)</span></label>
            <textarea id="wishes" rows={6} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} placeholder={'Keep Ramesh uncle and Suresh uncle apart\nDadi ko heater ke paas bithao'} />
            <div className="row">
              <button type="button" className="primary" disabled={!text.trim() || !!P.busy} onClick={read}>
                Read wishes
              </button>
              <span className="muted small">
                {useCloud ? 'Uses Amazon Bedrock (Nova Lite). Only this text is sent — not your guest list.' : 'Local demo: read by the built-in English/Hinglish parser in your browser.'}
              </span>
            </div>
            {parse && (
              <p className="small muted" aria-live="polite">
                Read by <b>{parse.engine === 'bedrock' ? 'Amazon Bedrock' : 'built-in parser'}</b> in {parse.ms} ms{parse.correlationId ? ` · request ${parse.correlationId.slice(0, 8)}` : ''}. {parse.note}
              </p>
            )}
            {parse && parse.unsupported.length > 0 && (
              <div className="callout warn">
                <b>Not understood</b> — add these manually below:
                <ul>{parse.unsupported.map((u, k) => <li key={k}>“{u}”</li>)}</ul>
              </div>
            )}
          </div>

          {drafts.length > 0 && <h2>Review {drafts.length} draft rule(s)</h2>}
          {drafts.map((d) => {
            const st = draftStatus(d);
            const needHardConfirm = d.priority === 'hard' && !d.priorityStated && d.type !== 'apart';
            return (
              <article key={d.id} className={`card draft ${st}`} aria-label={`Draft rule: ${d.source}`}>
                <header className="row">
                  <select aria-label="Rule type" value={d.type} onChange={(e) => patch(d.id, (x) => ({ ...x, type: e.target.value as DraftType }))}>
                    {(['apart', 'together', 'warm', 'nearStage'] as DraftType[]).map((t) => (
                      <option key={t} value={t}>{TYPE_LABEL[t]}</option>
                    ))}
                  </select>
                  <PriorityToggle value={d.priority} onChange={(p) => patch(d.id, (x) => ({ ...x, priority: p, priorityStated: false }))} />
                  <span className={`pill ${st === 'ready' ? 'ok' : st === 'needs_choice' ? 'warn' : 'bad'}`}>{st === 'ready' ? 'Ready' : st === 'needs_choice' ? 'Choose who' : 'Name not found'}</span>
                  <span className="muted small">{d.engine === 'bedrock' ? 'Bedrock' : 'built-in'}</span>
                </header>
                <blockquote>“{d.source}”</blockquote>
                <ul className="participants">
                  {d.participants.map((p, k) => (
                    <li key={k}>
                      <span className="phrase">“{p.phrase}” →</span>
                      {p.guestId && !p.suggested ? (
                        <b>{byId.get(p.guestId)?.name}</b>
                      ) : (
                        <span className="muted small">{p.suggested ? `maybe ${byId.get(p.guestId!)?.name}?` : p.candidates.length ? `${p.candidates.length} possible guests` : 'no match'}</span>
                      )}
                      <GuestPicker
                        guests={attending}
                        value={p.guestId}
                        candidates={p.candidates}
                        label={`Choose guest for ${p.phrase}`}
                        onChange={(gid) => patch(d.id, (x) => ({ ...x, participants: x.participants.map((q, j) => (j === k ? { ...q, guestId: gid, suggested: false } : q)) }))}
                      />
                    </li>
                  ))}
                </ul>
                {needHardConfirm && (
                  <label className="check small">
                    <input type="checkbox" checked={!!confirmHard[d.id]} onChange={(e) => setConfirmHard({ ...confirmHard, [d.id]: e.target.checked })} />
                    I confirm this is mandatory — a plan that cannot meet it will not be publishable.
                  </label>
                )}
                <div className="row end">
                  <button type="button" onClick={() => setDrafts((ds) => ds.filter((x) => x.id !== d.id))}>Reject</button>
                  <button type="button" className="primary" disabled={st !== 'ready' || (needHardConfirm && !confirmHard[d.id])} onClick={() => approve(d)}>
                    Approve rule
                  </button>
                </div>
              </article>
            );
          })}

          <ManualRule guests={attending} tables={input.tables} onAdd={(cs) => P.updateInput((i) => ({ ...i, constraints: [...i.constraints, ...cs.filter((c) => !existing.has(pairKey(c)))] }))} />
        </div>

        <aside className="card">
          <h2>Active rules ({input.constraints.length})</h2>
          {input.constraints.length === 0 && <p className="muted">None yet.</p>}
          <ul className="rule-list">
            {input.constraints.map((c) => (
              <li key={c.id}>
                <span>{describe(c, byId)}</span>
                <PriorityToggle
                  small
                  value={priorityOf(c)}
                  disabled={c.type === 'pin'}
                  onChange={(p) => {
                    if (p === 'hard' && !confirm('Make this rule mandatory? Plans that cannot meet it cannot be published.')) return;
                    P.updateInput((i) => ({ ...i, constraints: i.constraints.map((x) => (x.id === c.id ? { ...x, priority: p } : x)) }));
                  }}
                />
                <button type="button" className="icon danger" aria-label="Delete rule" onClick={() => P.updateInput((i) => ({ ...i, constraints: i.constraints.filter((x) => x.id !== c.id) }))}>✕</button>
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </section>
  );
}

function describe(c: Constraint, byId: Map<string, Guest>) {
  const n = (id: string) => byId.get(id)?.name ?? '(removed guest)';
  if (c.type === 'apart') return `🚫 ${n(c.a)} ↔ ${n(c.b)} apart`;
  if (c.type === 'together') return `🤝 ${n(c.a)} + ${n(c.b)} together`;
  if (c.type === 'warm') return `🔥 ${n(c.guest)} — warm seat`;
  if (c.type === 'nearStage') return `★ ${n(c.guest)} — near stage`;
  return `📌 ${n(c.guest)} — locked to ${c.table}`;
}

function PriorityToggle({ value, onChange, small, disabled }: { value: Priority; onChange: (p: Priority) => void; small?: boolean; disabled?: boolean }) {
  return (
    <div className={`seg ${small ? 'small' : ''}`} role="radiogroup" aria-label="Priority">
      {(['hard', 'soft'] as Priority[]).map((p) => (
        <button key={p} type="button" role="radio" aria-checked={value === p} className={value === p ? 'on' : ''} disabled={disabled} onClick={() => onChange(p)}>
          {p === 'hard' ? 'Mandatory' : 'Preference'}
        </button>
      ))}
    </div>
  );
}

function ManualRule({ guests, tables, onAdd }: { guests: Guest[]; tables: { id: string; name: string }[]; onAdd: (cs: Constraint[]) => void }) {
  const [type, setType] = useState<DraftType | 'pin'>('apart');
  const [a, setA] = useState<string | null>(null);
  const [b, setB] = useState<string | null>(null);
  const [table, setTable] = useState(tables[0]?.id ?? '');
  const [priority, setPriority] = useState<Priority>('hard');
  const pair = type === 'apart' || type === 'together';
  const ok = a && (!pair || (b && b !== a)) && (type !== 'pin' || table);
  return (
    <details className="card">
      <summary>➕ Add a rule manually</summary>
      <div className="row wrap">
        <label>
          Type
          <select value={type} onChange={(e) => setType(e.target.value as DraftType | 'pin')}>
            {(['apart', 'together', 'warm', 'nearStage', 'pin'] as const).map((t) => (
              <option key={t} value={t}>{TYPE_LABEL[t]}{t === 'together' ? ' (e.g. caregiver)' : ''}</option>
            ))}
          </select>
        </label>
        <div><span className="small">Guest</span><GuestPicker guests={guests} value={a} onChange={setA} label="First guest" /></div>
        {pair && <div><span className="small">and</span><GuestPicker guests={guests} value={b} onChange={setB} label="Second guest" /></div>}
        {type === 'pin' && (
          <label>
            Table
            <select value={table} onChange={(e) => setTable(e.target.value)}>
              {tables.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
        )}
        {type !== 'pin' && <PriorityToggle value={priority} onChange={setPriority} />}
      </div>
      <button
        type="button"
        className="primary"
        disabled={!ok}
        onClick={() => {
          if (!ok) return;
          if (type === 'pin') onAdd([{ id: `c${Date.now().toString(36)}`, type: 'pin', guest: a!, table, priority: 'hard', note: 'Locked manually' }]);
          else onAdd(draftToConstraints({ ...buildDraft(type, [], 'Added manually', guests, 'manual', priority), participants: (pair ? [a!, b!] : [a!]).map((id) => ({ phrase: id, guestId: id, candidates: [id], suggested: false })) }));
          setA(null);
          setB(null);
        }}
      >
        Add rule
      </button>
    </details>
  );
}
