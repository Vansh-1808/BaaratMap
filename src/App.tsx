import { useEffect, useMemo, useRef, useState } from 'react';
import type { Constraint, Guest, GuestTag, SolveInput, SolveResult, SolverSettings, Table, Zone } from '../shared/types';
import { DEFAULT_SETTINGS } from '../shared/types';
import { attendingGuests, generateHall } from '../shared/solver';
import { guestsFromCsv, guestsToCsv } from '../shared/csv';
import { cloudConfigured, listPlans, parseRules, savePlan, solveSeating, type Engine, type SavedPlan } from './api';

type Tab = 'guests' | 'hall' | 'rules' | 'plans';

const TAG_ICON: Record<GuestTag, string> = { elder: '👴', wheelchair: '♿', vip: '⭐', kid: '🧒' };
const ZONE_LABEL: Record<Zone, string> = { warm: 'Warm', normal: 'Normal', draughty: 'Draughty' };
const NEXT_ZONE: Record<Zone, Zone> = { warm: 'normal', normal: 'draughty', draughty: 'warm' };

const STORAGE_KEY = 'shaadi-seating-solver:v1';

function loadSaved(): Partial<{ guests: Guest[]; tables: Table[]; constraints: Constraint[]; settings: SolverSettings; result: SolveResult }> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
  } catch {
    return {};
  }
}

function download(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function App() {
  const saved = useMemo(loadSaved, []);
  const [tab, setTab] = useState<Tab>('guests');
  const [guests, setGuests] = useState<Guest[]>(saved.guests ?? []);
  const [tables, setTables] = useState<Table[]>(saved.tables ?? generateHall(44, 10, 6));
  const [constraints, setConstraints] = useState<Constraint[]>(saved.constraints ?? []);
  const [settings, setSettings] = useState<SolverSettings>({ ...DEFAULT_SETTINGS, ...(saved.settings ?? {}) });
  const [result, setResult] = useState<SolveResult | null>(saved.result ?? null);
  const [engine, setEngine] = useState<Engine | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string>('');
  const [selectedTable, setSelectedTable] = useState<string | null>(null);
  const [find, setFind] = useState('');
  const [guestFilter, setGuestFilter] = useState('');
  const [rulesText, setRulesText] = useState(
    'Keep Ramesh uncle and Suresh uncle apart\nKamala Kapoor and Gopal Kapoor near the stage\nKeep Saraswati Iyer away from the door\nSeat Rohan Kamath with Aarav Kapoor',
  );
  const [unmatched, setUnmatched] = useState<string[]>([]);
  const [plans, setPlans] = useState<SavedPlan[]>([]);
  const [planName, setPlanName] = useState('Kapoor–Iyer wedding');
  const [hallForm, setHallForm] = useState({ count: tables.length, capacity: tables[0]?.capacity ?? 10, perRow: 6 });
  const [newGuest, setNewGuest] = useState({ name: '', family: '', tags: [] as GuestTag[] });
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ guests, tables, constraints, settings, result }));
    } catch {
      /* storage unavailable — fine */
    }
  }, [guests, tables, constraints, settings, result]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const guestById = useMemo(() => new Map(guests.map((g) => [g.id, g])), [guests]);
  const attending = useMemo(() => attendingGuests(guests, settings.includeMaybe), [guests, settings.includeMaybe]);
  const seatsAvailable = tables.reduce((s, t) => s + t.capacity, 0);
  const constrained = useMemo(() => {
    const s = new Set<string>();
    for (const c of constraints) {
      if (c.type === 'apart' || c.type === 'together') {
        s.add(c.a);
        s.add(c.b);
      } else s.add(c.guest);
    }
    return s;
  }, [constraints]);
  const moved = useMemo(() => new Set(result?.moved ?? []), [result]);

  const byTable = useMemo(() => {
    const m = new Map<string, Guest[]>();
    if (!result) return m;
    for (const [gid, tid] of Object.entries(result.assignment)) {
      const g = guestById.get(gid);
      if (!g) continue;
      if (!m.has(tid)) m.set(tid, []);
      m.get(tid)!.push(g);
    }
    for (const list of m.values()) list.sort((a, b) => a.family.localeCompare(b.family) || a.name.localeCompare(b.name));
    return m;
  }, [result, guestById]);

  const findLower = find.trim().toLowerCase();
  const matchesFind = (g: Guest) => !!findLower && (g.name.toLowerCase().includes(findLower) || g.family.toLowerCase().includes(findLower));

  // ---------------- actions ----------------
  async function runSolve(keepStable: boolean) {
    if (!attending.length) {
      setToast('Add guests first — try “Load sample wedding”.');
      setTab('guests');
      return;
    }
    setBusy(true);
    const input: SolveInput = {
      guests,
      tables,
      constraints,
      settings,
      previous: keepStable && result ? result.assignment : undefined,
    };
    const { result: r, engine: e, note } = await solveSeating(input);
    setResult(r);
    setEngine(e);
    setBusy(false);
    setToast(
      note ??
        (keepStable
          ? `Re-solved: ${r.moved.length} guest(s) moved, ${r.hardViolations} hard problem(s).`
          : `Seated ${r.stats.seatedGuests} guests in ${r.stats.ms} ms.`),
    );
  }

  async function loadSample() {
    const res = await fetch('/sample-guests.csv');
    const text = await res.text();
    setGuests(guestsFromCsv(text));
    setConstraints([]);
    setResult(null);
    setToast('Loaded a 400+ guest winter wedding. Now add rules or hit “Solve seating”.');
  }

  async function onUpload(file: File) {
    const text = await file.text();
    const list = guestsFromCsv(text);
    if (!list.length) {
      setToast('No guests found. Expected columns: name,family,side,tags,rsvp');
      return;
    }
    setGuests(list);
    setConstraints([]);
    setResult(null);
    setToast(`Imported ${list.length} guests.`);
  }

  async function understandRules() {
    if (!guests.length) {
      setToast('Load guests first.');
      return;
    }
    setBusy(true);
    const r = await parseRules(rulesText, guests);
    setBusy(false);
    // de-duplicate against existing
    const key = (c: Constraint) => (c.type === 'apart' || c.type === 'together' ? `${c.type}:${[c.a, c.b].sort().join('|')}` : `${c.type}:${c.guest}`);
    const existing = new Set(constraints.map(key));
    const fresh = r.constraints.filter((c) => !existing.has(key(c)));
    setConstraints([...constraints, ...fresh]);
    setUnmatched(r.unmatched);
    setToast(`Added ${fresh.length} rule(s) using ${r.engine === 'bedrock' ? 'Amazon Bedrock' : 'the built-in parser'}.`);
  }

  function setRsvp(id: string, rsvp: Guest['rsvp']) {
    setGuests(guests.map((g) => (g.id === id ? { ...g, rsvp } : g)));
  }

  function addGuest() {
    if (!newGuest.name.trim()) return;
    const g: Guest = {
      id: `g${Date.now().toString(36)}`,
      name: newGuest.name.trim(),
      family: newGuest.family.trim() || newGuest.name.trim(),
      side: 'both',
      tags: newGuest.tags,
      rsvp: 'yes',
    };
    setGuests([...guests, g]);
    setNewGuest({ name: '', family: newGuest.family, tags: [] });
    setToast(`${g.name} added. Use “Re-solve” to fit them in without reshuffling everyone.`);
  }

  function updateTable(id: string, patch: Partial<Table>) {
    setTables(tables.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  }

  function regenerateHall() {
    setTables(generateHall(Math.max(1, hallForm.count), Math.max(1, hallForm.capacity), Math.max(1, hallForm.perRow)));
    setResult(null);
    setSelectedTable(null);
  }

  function exportCsv() {
    if (!result) return;
    const lines = ['table,zone,guest,family,tags'];
    for (const t of tables)
      for (const g of byTable.get(t.id) ?? []) lines.push([t.name, t.zone, g.name, g.family, g.tags.join(';')].map((x) => `"${x.replace(/"/g, '""')}"`).join(','));
    for (const id of result.unseated) {
      const g = guestById.get(id);
      if (g) lines.push(['UNSEATED', '', g.name, g.family, g.tags.join(';')].map((x) => `"${x}"`).join(','));
    }
    download('seating-plan.csv', lines.join('\n'));
  }

  async function doSave() {
    if (!result) return;
    try {
      await savePlan(planName, { guests, tables, constraints, settings }, result);
      setToast('Saved to DynamoDB.');
      setPlans(await listPlans());
    } catch (e) {
      setToast((e as Error).message);
    }
  }

  useEffect(() => {
    if (tab === 'plans' && cloudConfigured) listPlans().then(setPlans).catch(() => {});
  }, [tab]);

  const describe = (c: Constraint) => {
    const n = (id: string) => guestById.get(id)?.name ?? '?';
    switch (c.type) {
      case 'apart':
        return `🚫 ${n(c.a)} ↔ ${n(c.b)} apart`;
      case 'together':
        return `🤝 ${n(c.a)} + ${n(c.b)} together`;
      case 'warm':
        return `🔥 ${n(c.guest)} — warm spot`;
      case 'nearStage':
        return `🎤 ${n(c.guest)} — near stage`;
    }
  };

  const sel = tables.find((t) => t.id === selectedTable) ?? null;
  const rows = useMemo(() => {
    const r = new Map<number, Table[]>();
    for (const t of tables) {
      if (!r.has(t.row)) r.set(t.row, []);
      r.get(t.row)!.push(t);
    }
    return [...r.entries()].sort((a, b) => a[0] - b[0]).map(([, ts]) => ts.sort((a, b) => a.col - b.col));
  }, [tables]);

  const visibleGuests = guests.filter(
    (g) => !guestFilter || `${g.name} ${g.family}`.toLowerCase().includes(guestFilter.toLowerCase()),
  );

  // ---------------- render ----------------
  return (
    <div className="app">
      <header className="top">
        <div>
          <h1>
            <span className="logo">🪔</span> Shaadi Seating Solver
          </h1>
          <p className="sub">Seat 400 guests at a winter wedding — warm spots for grandparents, room for wheelchairs, and those two uncles at separate tables.</p>
        </div>
        <div className={`pill ${cloudConfigured ? 'ok' : ''}`}>{cloudConfigured ? '● Connected to AWS' : '○ Local mode (deploy AWS backend for cloud)'}</div>
      </header>

      <section className="stats">
        <Stat label="Attending" value={`${attending.length}`} />
        <Stat label="Seats" value={`${result?.stats.seatsUsed ?? '–'} / ${seatsAvailable}`} />
        <Stat label="Families together" value={result ? `${result.stats.familiesTogether} / ${result.stats.familiesTotal}` : '–'} />
        <Stat label="Elders in warm zone" value={result ? `${result.stats.eldersWarm} / ${result.stats.eldersTotal}` : '–'} />
        <Stat label="Hard problems" value={result ? `${result.hardViolations}` : '–'} tone={result ? (result.hardViolations ? 'bad' : 'good') : undefined} />
        <Stat label="Solved by" value={engine ? (engine === 'aws-lambda' ? 'AWS Lambda' : 'Browser') : '–'} sub={result ? `${result.stats.ms} ms` : undefined} />
      </section>

      <div className="layout">
        <aside className="side">
          <nav className="tabs">
            {(['guests', 'hall', 'rules', 'plans'] as Tab[]).map((t) => (
              <button key={t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>
                {t === 'guests' ? `Guests (${guests.length})` : t === 'hall' ? 'Hall' : t === 'rules' ? `Rules (${constraints.length})` : 'Plans'}
              </button>
            ))}
          </nav>

          {tab === 'guests' && (
            <div className="panel">
              <div className="row">
                <button className="primary" onClick={loadSample}>Load sample wedding</button>
                <button onClick={() => fileRef.current?.click()}>Upload CSV</button>
                <input ref={fileRef} type="file" accept=".csv,text/csv" hidden onChange={(e) => e.target.files?.[0] && onUpload(e.target.files[0])} />
              </div>
              <p className="hint">
                CSV columns: <code>name,family,side,tags,rsvp</code> — tags: elder; wheelchair; vip; kid.{' '}
                <a href="#" onClick={(e) => { e.preventDefault(); download('guests.csv', guestsToCsv(guests.length ? guests : [])); }}>Download current list</a>
              </p>

              <details className="add">
                <summary>➕ Last-minute RSVP</summary>
                <input placeholder="Name" value={newGuest.name} onChange={(e) => setNewGuest({ ...newGuest, name: e.target.value })} />
                <input placeholder="Family (e.g. Bhat (Udupi))" value={newGuest.family} onChange={(e) => setNewGuest({ ...newGuest, family: e.target.value })} />
                <div className="row">
                  {(Object.keys(TAG_ICON) as GuestTag[]).map((t) => (
                    <label key={t} className="chk">
                      <input
                        type="checkbox"
                        checked={newGuest.tags.includes(t)}
                        onChange={(e) => setNewGuest({ ...newGuest, tags: e.target.checked ? [...newGuest.tags, t] : newGuest.tags.filter((x) => x !== t) })}
                      />
                      {TAG_ICON[t]} {t}
                    </label>
                  ))}
                </div>
                <button onClick={addGuest}>Add guest</button>
              </details>

              <input className="search" placeholder="Filter guests…" value={guestFilter} onChange={(e) => setGuestFilter(e.target.value)} />
              <ul className="guests">
                {visibleGuests.slice(0, 300).map((g) => (
                  <li key={g.id} className={g.rsvp === 'no' ? 'declined' : ''}>
                    <div>
                      <strong>{g.name}</strong> {g.tags.map((t) => <span key={t} title={t}>{TAG_ICON[t]}</span>)}
                      <div className="fam">{g.family}{result?.assignment[g.id] ? ` · ${tables.find((t) => t.id === result.assignment[g.id])?.name ?? ''}` : ''}</div>
                    </div>
                    <select value={g.rsvp} onChange={(e) => setRsvp(g.id, e.target.value as Guest['rsvp'])}>
                      <option value="yes">Yes</option>
                      <option value="maybe">Maybe</option>
                      <option value="no">No</option>
                    </select>
                  </li>
                ))}
                {visibleGuests.length > 300 && <li className="hint">…and {visibleGuests.length - 300} more (use the filter)</li>}
                {!guests.length && <li className="hint">No guests yet. Load the sample or upload a CSV.</li>}
              </ul>
            </div>
          )}

          {tab === 'hall' && (
            <div className="panel">
              <div className="grid3">
                <label>Tables<input type="number" min={1} value={hallForm.count} onChange={(e) => setHallForm({ ...hallForm, count: +e.target.value })} /></label>
                <label>Seats each<input type="number" min={1} value={hallForm.capacity} onChange={(e) => setHallForm({ ...hallForm, capacity: +e.target.value })} /></label>
                <label>Per row<input type="number" min={1} value={hallForm.perRow} onChange={(e) => setHallForm({ ...hallForm, perRow: +e.target.value })} /></label>
              </div>
              <button onClick={regenerateHall}>Rebuild hall</button>
              <p className="hint">
                Front row is near the stage. The back row is by the entrance (draughty). Aisle-end tables are wheelchair accessible. Click any table on the plan to edit it.
              </p>
              {sel ? (
                <div className="editor">
                  <h3>{sel.name}</h3>
                  <label>Seats<input type="number" min={1} value={sel.capacity} onChange={(e) => updateTable(sel.id, { capacity: Math.max(1, +e.target.value) })} /></label>
                  <label>
                    Zone
                    <select value={sel.zone} onChange={(e) => updateTable(sel.id, { zone: e.target.value as Zone })}>
                      <option value="warm">Warm (heaters / indoors)</option>
                      <option value="normal">Normal</option>
                      <option value="draughty">Draughty (door / open side)</option>
                    </select>
                  </label>
                  <label className="chk"><input type="checkbox" checked={sel.accessible} onChange={(e) => updateTable(sel.id, { accessible: e.target.checked })} /> ♿ Wheelchair accessible</label>
                  <label className="chk"><input type="checkbox" checked={sel.nearStage} onChange={(e) => updateTable(sel.id, { nearStage: e.target.checked })} /> 🎤 Near stage</label>
                </div>
              ) : (
                <p className="hint">No table selected.</p>
              )}
              <h3>Settings</h3>
              <label className="chk"><input type="checkbox" checked={settings.keepFamiliesTogether} onChange={(e) => setSettings({ ...settings, keepFamiliesTogether: e.target.checked })} /> Keep families together</label>
              <label className="chk"><input type="checkbox" checked={settings.includeMaybe} onChange={(e) => setSettings({ ...settings, includeMaybe: e.target.checked })} /> Reserve seats for “maybe” RSVPs</label>
              <label>Seats taken by a wheelchair<input type="number" min={1} max={4} value={settings.wheelchairSeats} onChange={(e) => setSettings({ ...settings, wheelchairSeats: Math.max(1, +e.target.value) })} /></label>
              <label>Effort<select value={settings.effort} onChange={(e) => setSettings({ ...settings, effort: +e.target.value })}><option value={1}>Quick</option><option value={2}>Normal</option><option value={5}>Thorough</option></select></label>
            </div>
          )}

          {tab === 'rules' && (
            <div className="panel">
              <p className="hint">Write wishes in plain English, one per line. {cloudConfigured ? 'Amazon Bedrock reads them.' : 'Deploy the backend to use Amazon Bedrock; the built-in parser is used for now.'}</p>
              <textarea rows={7} value={rulesText} onChange={(e) => setRulesText(e.target.value)} />
              <button className="primary" disabled={busy} onClick={understandRules}>Understand rules</button>
              {unmatched.length > 0 && (
                <div className="warn">
                  <strong>Couldn't use:</strong>
                  <ul>{unmatched.map((u, k) => <li key={k}>{u}</li>)}</ul>
                </div>
              )}
              <ul className="rules">
                {constraints.map((c) => (
                  <li key={c.id}>
                    <span>{describe(c)}</span>
                    <button className="x" onClick={() => setConstraints(constraints.filter((x) => x.id !== c.id))}>×</button>
                  </li>
                ))}
                {!constraints.length && <li className="hint">No rules yet.</li>}
              </ul>
            </div>
          )}

          {tab === 'plans' && (
            <div className="panel">
              {cloudConfigured ? (
                <>
                  <input value={planName} onChange={(e) => setPlanName(e.target.value)} />
                  <button className="primary" disabled={!result} onClick={doSave}>Save current plan</button>
                  <ul className="rules">
                    {plans.map((p) => (
                      <li key={p.id}>
                        <span>{p.name}<br /><small>{new Date(p.createdAt).toLocaleString()}</small></span>
                        <button onClick={() => { setGuests(p.input.guests); setTables(p.input.tables); setConstraints(p.input.constraints); setSettings(p.input.settings); setResult(p.result); setToast(`Loaded “${p.name}”.`); }}>Load</button>
                      </li>
                    ))}
                    {!plans.length && <li className="hint">No saved plans yet.</li>}
                  </ul>
                </>
              ) : (
                <p className="hint">Saving plans to DynamoDB needs the AWS backend. Run <code>npx ampx sandbox</code> (see README). Your work is kept in this browser meanwhile.</p>
              )}
            </div>
          )}
        </aside>

        <main className="main">
          <div className="toolbar">
            <button className="primary big" disabled={busy} onClick={() => runSolve(false)}>{busy ? 'Working…' : '✨ Solve seating'}</button>
            <button disabled={busy || !result} onClick={() => runSolve(true)} title="Fit RSVP changes while moving as few people as possible">🔁 Re-solve, keep seats stable</button>
            <button disabled={!result} onClick={exportCsv}>⬇ Export CSV</button>
            <button disabled={!result} onClick={() => window.print()}>🖨 Print</button>
            <input className="search" placeholder="Find a guest on the plan…" value={find} onChange={(e) => setFind(e.target.value)} />
          </div>

          <div className="legend">
            <span className="z warm">Warm</span>
            <span className="z normal">Normal</span>
            <span className="z draughty">Draughty</span>
            <span>♿ accessible</span>
            <span>🎤 near stage</span>
            <span className="mv">moved in re-solve</span>
            <span className="rule">has a rule</span>
          </div>

          <div className="hall">
            <div className="stage">🎤 STAGE · MANDAP</div>
            {rows.map((row, ri) => (
              <div className="trow" key={ri} style={{ gridTemplateColumns: `repeat(${Math.max(...rows.map((r) => r.length))}, minmax(0, 1fr))` }}>
                {row.map((t) => {
                  const list = byTable.get(t.id) ?? [];
                  const used = list.reduce((s, g) => s + (g.tags.includes('wheelchair') ? settings.wheelchairSeats : 1), 0);
                  const hit = list.some(matchesFind);
                  return (
                    <div
                      key={t.id}
                      className={`table ${t.zone} ${selectedTable === t.id ? 'sel' : ''} ${hit ? 'hit' : ''} ${used > t.capacity ? 'over' : ''}`}
                      onClick={() => { setSelectedTable(t.id); setTab('hall'); }}
                      onDoubleClick={() => updateTable(t.id, { zone: NEXT_ZONE[t.zone] })}
                      title={`${t.name} · ${ZONE_LABEL[t.zone]}${t.accessible ? ' · accessible' : ''}${t.nearStage ? ' · near stage' : ''} — double-click to change zone`}
                    >
                      <div className="thead">
                        <span>{t.name.replace('Table ', 'T')}</span>
                        <span className="icons">{t.accessible ? '♿' : ''}{t.nearStage ? '🎤' : ''}</span>
                        <span className="cap">{result ? `${used}/${t.capacity}` : t.capacity}</span>
                      </div>
                      <ul>
                        {list.map((g) => (
                          <li key={g.id} className={`${moved.has(g.id) ? 'mv' : ''} ${constrained.has(g.id) ? 'rule' : ''} ${matchesFind(g) ? 'found' : ''}`} title={`${g.name} — ${g.family}`}>
                            {g.tags.map((tg) => TAG_ICON[tg]).join('')}{g.name}
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </div>
            ))}
            <div className="entrance">🚪 ENTRANCE · cold draught</div>
          </div>
        </main>

        <aside className="report">
          <h2>Report</h2>
          {!result && <p className="hint">Solve to see what worked and what could not be met.</p>}
          {result && (
            <>
              {result.hardViolations === 0 ? (
                <div className="good">✅ All hard rules met — capacity, wheelchair access and every keep-apart request.</div>
              ) : (
                <div className="bad">⚠️ {result.hardViolations} hard problem(s) — see below.</div>
              )}
              {result.moved.length > 0 && <div className="note">🔁 {result.moved.length} guest(s) moved to fit the changes.</div>}
              {result.unseated.length > 0 && (
                <div className="bad">
                  Unseated: {result.unseated.slice(0, 12).map((id) => guestById.get(id)?.name).join(', ')}
                  {result.unseated.length > 12 ? '…' : ''}
                </div>
              )}
              <ul className="issues">
                {result.issues.map((i, k) => (
                  <li key={k} className={i.severity}>{i.message}</li>
                ))}
                {!result.issues.length && <li className="hint">No compromises needed. 🎉</li>}
              </ul>
            </>
          )}
        </aside>
      </div>

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'good' | 'bad' }) {
  return (
    <div className={`stat ${tone ?? ''}`}>
      <div className="v">{value}</div>
      <div className="l">{label}{sub ? ` · ${sub}` : ''}</div>
    </div>
  );
}
