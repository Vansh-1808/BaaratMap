import { useMemo, useState } from 'react';
import type { Planner } from '../lib/usePlanner';
import type { ChairLayout, Constraint, Guest, Priority } from '../../shared/types';
import { chairExists, seatLabel } from '../../shared/chairs';
import { priorityOf } from '../../shared/types';
import { draftStatus, draftToConstraints, draftsFromStructured, parseRuleDrafts, buildDraft, type DraftParse, type DraftType, type RuleDraft } from '../../shared/rules';
import { pairKey } from '../../shared/units';
import { GuestPicker } from '../components/common';
import { Icon } from '../components/Icon';
import { StepHeader, StepFooter } from '../components/Layout';
import { cloudParseRaw, setStatus } from '../lib/cloud';
import { SAMPLE_WISHES } from '../lib/sample';

const TYPE_LABEL: Record<DraftType | 'pin', string> = { apart: 'Keep apart', together: 'Seat together', warm: 'Warm seat', nearStage: 'Near the stage', pin: 'Locked to table' };

export function RulesStep({ P, next, back, useCloud }: { P: Planner; next: () => void; back: () => void; useCloud: boolean }) {
  const input = P.event!.input;
  const attending = useMemo(() => input.guests.filter((g) => g.rsvp !== 'no'), [input.guests]);
  const byId = useMemo(() => new Map(input.guests.map((g) => [g.id, g])), [input.guests]);
  const layout = P.event!.input.seating?.mode === 'chair' ? P.event!.input.seating.chairs : undefined;
  const [text, setText] = useState(P.event!.synthetic ? (layout ? SAMPLE_WISHES.replace('alag tables pe', 'alag rows mein') : SAMPLE_WISHES) : '');
  const [parse, setParse] = useState<(DraftParse & { ms: number; note?: string; correlationId?: string }) | null>(null);
  const [drafts, setDrafts] = useState<RuleDraft[]>([]);
  const [confirmHard, setConfirmHard] = useState<Record<string, boolean>>({});
  const [editingKey, setEditingKey] = useState<string | null>(null);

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
  const approveMany = (ds: RuleDraft[]) => {
    const seen = new Set(existing);
    const add: Constraint[] = [];
    for (const d of ds) for (const c of draftToConstraints(d)) if (!seen.has(pairKey(c))) (seen.add(pairKey(c)), add.push(c));
    if (add.length) P.updateInput((i) => ({ ...i, constraints: [...i.constraints, ...add] }));
    const ids = new Set(ds.map((d) => d.id));
    setDrafts((x) => x.filter((d) => !ids.has(d.id)));
    P.toast('success', `${add.length} rule${add.length === 1 ? '' : 's'} added.`);
  };
  const patch = (id: string, fn: (d: RuleDraft) => RuleDraft) => setDrafts((ds) => ds.map((d) => (d.id === id ? fn(d) : d)));

  const EXAMPLES = ['Keep Ramesh uncle and Suresh uncle apart', 'Dadi ko heater ke paas bithao', 'Seat Rohan Kamath with Aarav Kapoor if possible'];
  const hard = input.constraints.filter((c) => priorityOf(c) === 'hard');
  const soft = input.constraints.filter((c) => priorityOf(c) === 'soft');
  return (
    <section className="step" aria-labelledby="h-rules">
      <StepHeader
        id="h-rules"
        title="Rules"
        sub={`Write the family's wishes in plain English or Hinglish. Each becomes a rule you review before it counts.${layout ? ` In chairs, “together” means touching chairs and “apart” means at least ${layout.apartRows} row${layout.apartRows === 1 ? '' : 's'} or ${layout.apartChairs} chair widths away.` : ''}`}
        actions={
          <button type="button" className="primary" onClick={next}>
            Continue to seating <Icon name="chevronRight" />
          </button>
        }
      />

      <div className="rules-layout">
        <div className="rules-main">
          <div className="card wish-card">
            <label htmlFor="wishes" className="field-label">What does the family want?</label>
            <textarea id="wishes" rows={4} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} placeholder={'Keep Ramesh uncle and Suresh uncle apart\nDadi ko heater ke paas bithao'} />
            <div className="example-chips" aria-label="Examples">
              <span className="muted small">Try:</span>
              {EXAMPLES.map((ex) => (
                <button key={ex} type="button" className="chip" onClick={() => setText((t) => (t.trim() ? `${t.trim()}\n${ex}` : ex))}>{ex}</button>
              ))}
            </div>
            <div className="row between">
              <span className="muted small">
                <Icon name={useCloud ? 'cloud' : 'shield'} size={14} /> {useCloud ? 'Read by Amazon Bedrock. Only this text is sent — never your guest list.' : 'Read in your browser (local demo).'}
              </span>
              <button type="button" className="primary" disabled={!text.trim() || !!P.busy} onClick={read}>
                <Icon name="sparkle" /> Read wishes
              </button>
            </div>
            {parse && (
              <p className="small muted" aria-live="polite">
                Read by {parse.engine === 'bedrock' ? 'Amazon Bedrock' : 'the built-in reader'} in {parse.ms} ms{parse.correlationId ? ` · request ${parse.correlationId.slice(0, 8)}` : ''}. {parse.note}
              </p>
            )}
            {parse && parse.unsupported.length > 0 && (
              <div className="callout warn">
                <b>Not understood</b> — add these with “Add a rule yourself” below:
                <ul>{parse.unsupported.map((u, k) => <li key={k}>“{u}”</li>)}</ul>
              </div>
            )}
          </div>

          {drafts.length > 0 && (
            <div className="row between">
              <h2 className="section-title">Review {drafts.length} suggested rule{drafts.length === 1 ? '' : 's'}</h2>
              {(() => {
                const ready = drafts.filter((d) => draftStatus(d) === 'ready' && !(d.priority === 'hard' && !d.priorityStated && d.type !== 'apart'));
                return ready.length > 1 ? (
                  <button type="button" className="secondary small" onClick={() => approveMany(ready)}>
                    <Icon name="check" size={16} /> Approve all ready ({ready.length})
                  </button>
                ) : null;
              })()}
            </div>
          )}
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
                </header>
                <blockquote>“{d.source}”</blockquote>
                <ul className="participants">
                  {d.participants.map((p, k) => {
                    const resolved = !!p.guestId && !p.suggested;
                    const editing = editingKey === `${d.id}:${k}`;
                    return (
                      <li key={k} className={resolved && !editing ? 'resolved' : ''}>
                        <span className="phrase">“{p.phrase}”</span>
                        <Icon name="arrowRight" size={14} className="muted" />
                        {resolved && !editing ? (
                          <>
                            <b className="who">{byId.get(p.guestId!)?.name}</b>
                            <span className="muted small">{byId.get(p.guestId!)?.family}</span>
                            <button type="button" className="link small" onClick={() => setEditingKey(`${d.id}:${k}`)} aria-label={`Change guest for ${p.phrase}`}>Change</button>
                          </>
                        ) : (
                          <div className="who-pick">
                            <span className="muted small">{p.suggested ? `Did you mean ${byId.get(p.guestId!)?.name}?` : p.candidates.length ? `${p.candidates.length} possible guests — choose one` : 'No guest with this name — search'}</span>
                            <GuestPicker
                              guests={attending}
                              value={p.guestId}
                              candidates={p.candidates}
                              label={`Choose guest for ${p.phrase}`}
                              onChange={(gid) => {
                                patch(d.id, (x) => ({ ...x, participants: x.participants.map((q, j) => (j === k ? { ...q, guestId: gid, suggested: false } : q)) }));
                                setEditingKey(null);
                              }}
                            />
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
                {needHardConfirm && (
                  <label className="check small">
                    <input type="checkbox" checked={!!confirmHard[d.id]} onChange={(e) => setConfirmHard({ ...confirmHard, [d.id]: e.target.checked })} />
                    I confirm this is mandatory — a plan that cannot meet it will not be publishable.
                  </label>
                )}
                <div className="row end">
                  <button type="button" className="ghost" onClick={() => setDrafts((ds) => ds.filter((x) => x.id !== d.id))}>Reject</button>
                  <button type="button" className="primary" disabled={st !== 'ready' || (needHardConfirm && !confirmHard[d.id])} onClick={() => approve(d)}>
                    Approve rule
                  </button>
                </div>
              </article>
            );
          })}

          <ManualRule guests={attending} chairs={input.seating?.mode === 'chair' ? input.seating.chairs : undefined} tables={input.tables} onAdd={(cs) => P.updateInput((i) => ({ ...i, constraints: [...i.constraints, ...cs.filter((c) => !existing.has(pairKey(c)))] }))} />
        </div>

        <aside className="card rules-side">
          <h2>Active rules <span className="count">{input.constraints.length}</span></h2>
          {input.constraints.length === 0 && <p className="muted small">No rules yet. Approved rules appear here.</p>}
          {[
            { label: 'Mandatory', hint: 'Must hold for a plan to be published', list: hard, cls: 'hard' },
            { label: 'Preferences', hint: 'Followed when possible', list: soft, cls: 'soft' },
          ].map(
            (g) =>
              g.list.length > 0 && (
                <div key={g.label} className={`rule-group ${g.cls}`}>
                  <h3>
                    {g.label} <span className="count">{g.list.length}</span>
                  </h3>
                  <p className="muted small">{g.hint}</p>
                  <ul className="rule-list">
                    {g.list.map((c) => (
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
                        <button type="button" className="icon" aria-label="Delete rule" onClick={() => P.updateInput((i) => ({ ...i, constraints: i.constraints.filter((x) => x.id !== c.id) }))}>
                          <Icon name="x" size={16} />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ),
          )}
        </aside>
      </div>
      <StepFooter back={back} next={next} nextLabel="Continue to seating" hint="Rules are optional." />
    </section>
  );
}

function describe(c: Constraint, byId: Map<string, Guest>) {
  const n = (id: string) => byId.get(id)?.name ?? '(removed guest)';
  if (c.type === 'apart') return `🚫 ${n(c.a)} ↔ ${n(c.b)} apart`;
  if (c.type === 'together') return `🤝 ${n(c.a)} + ${n(c.b)} together`;
  if (c.type === 'warm') return `🔥 ${n(c.guest)} — warm seat`;
  if (c.type === 'nearStage') return `★ ${n(c.guest)} — near stage`;
  return `📌 ${n(c.guest)} — locked to ${seatLabel(c.table, [])}`;
}

function PriorityToggle({ value, onChange, small, disabled }: { value: Priority; onChange: (p: Priority) => void; small?: boolean; disabled?: boolean }) {
  return (
    <div className={`seg prio ${small ? 'small' : ''}`} role="radiogroup" aria-label="Mandatory or preference">
      {(['hard', 'soft'] as Priority[]).map((p) => (
        <button key={p} type="button" role="radio" aria-checked={value === p} className={value === p ? 'on' : ''} disabled={disabled} onClick={() => onChange(p)}>
          {p === 'hard' ? (small ? 'Must' : 'Mandatory') : small ? 'Prefer' : 'Preference'}
        </button>
      ))}
    </div>
  );
}

function ManualRule({ guests, tables, chairs, onAdd }: { guests: Guest[]; chairs?: ChairLayout; tables: { id: string; name: string }[]; onAdd: (cs: Constraint[]) => void }) {
  const [type, setType] = useState<DraftType | 'pin'>('apart');
  const [a, setA] = useState<string | null>(null);
  const [b, setB] = useState<string | null>(null);
  const [tableId, setTable] = useState(tables[0]?.id ?? '');
  const [chairText, setChairText] = useState('');
  const table = chairs ? (chairExists(chairs, `c:${chairText}`) ? `c:${chairText}` : '') : tableId;
  const [priority, setPriority] = useState<Priority>('hard');
  const pair = type === 'apart' || type === 'together';
  const ok = a && (!pair || (b && b !== a)) && (type !== 'pin' || table);
  return (
    <details className="card">
      <summary><Icon name="plus" size={16} /> Add a rule yourself</summary>
      <div className="row wrap">
        <label>
          Type
          <select value={type} onChange={(e) => setType(e.target.value as DraftType | 'pin')}>
            {(['apart', 'together', 'warm', 'nearStage', 'pin'] as const).map((t) => (
              <option key={t} value={t}>{t === 'pin' && chairs ? 'Locked to chair' : TYPE_LABEL[t]}{t === 'together' ? ' (e.g. caregiver)' : ''}</option>
            ))}
          </select>
        </label>
        <div><span className="small">Guest</span><GuestPicker guests={guests} value={a} onChange={setA} label="First guest" /></div>
        {pair && <div><span className="small">and</span><GuestPicker guests={guests} value={b} onChange={setB} label="Second guest" /></div>}
        {type === 'pin' && chairs && (
          <label>
            Chair
            <input value={chairText} placeholder="e.g. C12" maxLength={5} onChange={(e) => setChairText(e.target.value.toUpperCase().replace(/\s/g, ''))} />
          </label>
        )}
        {type === 'pin' && !chairs && (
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
