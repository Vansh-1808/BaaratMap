import { useMemo, useRef, useState } from 'react';
import type { Planner } from '../lib/usePlanner';
import type { Guest, GuestTag } from '../../shared/types';
import { GUEST_TAGS } from '../../shared/types';
import { CSV_TEMPLATE, guestsToCsv, importGuestsCsv, stableGuestId, type CsvImport } from '../../shared/csv';
import { Modal, Empty } from '../components/common';
import { Icon } from '../components/Icon';
import { StepHeader, StepFooter, Stat } from '../components/Layout';
import { download } from '../lib/download';

const TAG_LABEL: Record<GuestTag, string> = { elder: 'Elder', wheelchair: 'Wheelchair', vip: 'VIP', kid: 'Child' };
const PAGE = 25;

export function GuestsStep({ P, next }: { P: Planner; next: () => void }) {
  const guests = P.event!.input.guests;
  const [q, setQ] = useState('');
  const [rsvp, setRsvp] = useState<'all' | Guest['rsvp']>('all');
  const [tag, setTag] = useState<'all' | GuestTag>('all');
  const [page, setPage] = useState(0);
  const [preview, setPreview] = useState<CsvImport | null>(null);
  const [adding, setAdding] = useState({ name: '', family: '', tags: [] as GuestTag[] });
  const [showAdd, setShowAdd] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const counts = useMemo(() => {
    const c = { yes: 0, maybe: 0, no: 0, elder: 0, wheelchair: 0, families: new Set<string>() };
    for (const g of guests) {
      c[g.rsvp]++;
      if (g.rsvp !== 'no') {
        if (g.tags.includes('elder')) c.elder++;
        if (g.tags.includes('wheelchair')) c.wheelchair++;
        c.families.add(g.family);
      }
    }
    return c;
  }, [guests]);

  const filtered = useMemo(() => {
    const ql = q.trim().toLowerCase();
    return guests.filter((g) => (rsvp === 'all' || g.rsvp === rsvp) && (tag === 'all' || g.tags.includes(tag)) && (!ql || `${g.name} ${g.family}`.toLowerCase().includes(ql)));
  }, [guests, q, rsvp, tag]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const shown = filtered.slice(page * PAGE, page * PAGE + PAGE);

  const edit = (id: string, patch: Partial<Guest>) => P.updateInput((i) => ({ ...i, guests: i.guests.map((g) => (g.id === id ? { ...g, ...patch } : g)) }));

  const applyImport = (mode: 'replace' | 'merge') => {
    if (!preview) return;
    P.updateInput((i) => {
      if (mode === 'replace') {
        const ids = new Set(preview.guests.map((g) => g.id));
        return { ...i, guests: preview.guests, constraints: i.constraints.filter((c) => (c.type === 'apart' || c.type === 'together' ? ids.has(c.a) && ids.has(c.b) : ids.has(c.guest))) };
      }
      const byId = new Map(i.guests.map((g) => [g.id, g]));
      for (const g of preview.guests) byId.set(g.id, g);
      return { ...i, guests: [...byId.values()] };
    });
    P.toast('success', `${mode === 'replace' ? 'Replaced the list with' : 'Merged'} ${preview.guests.length} guests. Re-run seating to update the plan.`);
    setPreview(null);
  };

  const attending = counts.yes + (P.event!.input.settings.includeMaybe ? counts.maybe : 0);
  return (
    <section className="step" aria-labelledby="h-guests">
      <StepHeader
        id="h-guests"
        title="Guests"
        sub="Import your guest list or add guests. Tags tell the planner who needs a warm seat or wheelchair space."
        actions={
          <>
            <button type="button" className={guests.length ? 'secondary' : 'primary'} onClick={() => fileRef.current?.click()}>
              <Icon name="upload" /> Import CSV
            </button>
            <button type="button" className="secondary" onClick={() => setShowAdd(true)}>
              <Icon name="plus" /> Add guest
            </button>
            {guests.length > 0 && (
              <button type="button" className="primary" onClick={next}>
                Continue to venue <Icon name="chevronRight" />
              </button>
            )}
          </>
        }
      />
      <input
        ref={fileRef}
        type="file"
        accept=".csv,text/csv"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          if (f.size > 1_000_000) return P.toast('error', 'That file is larger than 1 MB.');
          setPreview(importGuestsCsv(await f.text()));
        }}
      />

      {guests.length > 0 && (
        <div className="kpis" aria-label="Guest summary">
          <Stat icon="users" value={attending} label="seated guests" />
          <Stat value={counts.yes} label="yes" />
          <Stat value={counts.maybe} label="maybe" />
          <Stat value={counts.no} label="declined" />
          <Stat value={counts.families.size} label="families" />
          <Stat icon="flame" value={counts.elder} label="elders" />
          <Stat icon="wheelchair" value={counts.wheelchair} label="wheelchair users" />
        </div>
      )}

      {guests.length === 0 ? (
        <Empty>
          <Icon name="users" size={28} />
          <h2>No guests yet</h2>
          <p>Import a CSV with columns <code>name, family, side, tags, rsvp</code>, or add guests one by one. From Excel or Google Sheets, save the sheet as CSV first.</p>
          <div className="row center">
            <button type="button" className="primary" onClick={() => fileRef.current?.click()}><Icon name="upload" /> Import CSV</button>
            <button type="button" className="secondary" onClick={() => download('guest-template.csv', CSV_TEMPLATE, 'text/csv')}><Icon name="download" /> Download template</button>
          </div>
        </Empty>
      ) : (
        <div className="panel">
          <div className="filterbar">
            <label className="search-field">
              <Icon name="search" />
              <span className="sr-only">Search guests</span>
              <input type="search" placeholder="Search name or family" value={q} onChange={(e) => (setQ(e.target.value), setPage(0))} />
            </label>
            <div className="seg" role="radiogroup" aria-label="Filter by RSVP">
              {(['all', 'yes', 'maybe', 'no'] as const).map((r) => (
                <button key={r} type="button" role="radio" aria-checked={rsvp === r} className={rsvp === r ? 'on' : ''} onClick={() => (setRsvp(r), setPage(0))}>
                  {r === 'all' ? `All ${guests.length}` : r === 'yes' ? `Yes ${counts.yes}` : r === 'maybe' ? `Maybe ${counts.maybe}` : `Declined ${counts.no}`}
                </button>
              ))}
            </div>
            <label className="inline">
              <span className="sr-only">Filter by need</span>
              <select value={tag} onChange={(e) => (setTag(e.target.value as typeof tag), setPage(0))}>
                <option value="all">All needs</option>
                {GUEST_TAGS.map((t) => (
                  <option key={t} value={t}>{TAG_LABEL[t]}</option>
                ))}
              </select>
            </label>
            <details className="menu">
              <summary className="ghost-btn" aria-label="More guest actions">More</summary>
              <div className="menu-pop">
                <button type="button" onClick={() => download('guest-template.csv', CSV_TEMPLATE, 'text/csv')}><Icon name="download" /> CSV template</button>
                <button type="button" onClick={() => download('guests.csv', guestsToCsv(guests), 'text/csv')}><Icon name="download" /> Export guests</button>
              </div>
            </details>
          </div>

          <div className="table-wrap">
            <table className="grid" aria-label="Guest list">
              <thead>
                <tr>
                  <th scope="col">Guest</th>
                  <th scope="col">Needs</th>
                  <th scope="col">RSVP</th>
                  <th scope="col"><span className="sr-only">Remove</span></th>
                </tr>
              </thead>
              <tbody>
                {shown.map((g) => (
                  <tr key={g.id} className={g.rsvp === 'no' ? 'declined' : ''}>
                    <td>
                      <span className="g-name">{g.name}</span>
                      <span className="g-family">{g.family}</span>
                    </td>
                    <td>
                      <div className="tag-toggles">
                        {GUEST_TAGS.map((t) => (
                          <button key={t} type="button" className={`tag ${g.tags.includes(t) ? 'on' : ''}`} aria-pressed={g.tags.includes(t)} aria-label={`${TAG_LABEL[t]} for ${g.name}`} onClick={() => edit(g.id, { tags: g.tags.includes(t) ? g.tags.filter((x) => x !== t) : [...g.tags, t] })}>
                            {TAG_LABEL[t]}
                          </button>
                        ))}
                      </div>
                    </td>
                    <td>
                      <select className={`rsvp ${g.rsvp}`} aria-label={`RSVP for ${g.name}`} value={g.rsvp} onChange={(e) => edit(g.id, { rsvp: e.target.value as Guest['rsvp'] })}>
                        <option value="yes">Yes</option>
                        <option value="maybe">Maybe</option>
                        <option value="no">Declined</option>
                      </select>
                    </td>
                    <td className="cell-action">
                      <button
                        type="button"
                        className="icon"
                        aria-label={`Remove ${g.name}`}
                        onClick={() => confirm(`Remove ${g.name}? (Setting RSVP to “Declined” keeps them on record.)`) && P.updateInput((i) => ({ ...i, guests: i.guests.filter((x) => x.id !== g.id), constraints: i.constraints.filter((c) => (c.type === 'apart' || c.type === 'together' ? c.a !== g.id && c.b !== g.id : c.guest !== g.id)) }))}
                      >
                        <Icon name="trash" size={16} />
                      </button>
                    </td>
                  </tr>
                ))}
                {!shown.length && (
                  <tr>
                    <td colSpan={4} className="muted center">No guests match these filters.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="pager">
            <span className="muted small">
              {filtered.length ? page * PAGE + 1 : 0}–{Math.min(filtered.length, (page + 1) * PAGE)} of {filtered.length}
            </span>
            <button type="button" className="icon" disabled={page === 0} onClick={() => setPage(page - 1)} aria-label="Previous page"><Icon name="chevronLeft" /></button>
            <button type="button" className="icon" disabled={page >= pages - 1} onClick={() => setPage(page + 1)} aria-label="Next page"><Icon name="chevronRight" /></button>
          </div>
        </div>
      )}

      <StepFooter next={guests.length ? next : undefined} nextLabel="Continue to venue" hint={P.event!.input.settings.includeMaybe ? '“Maybe” guests get a seat. Change this under Venue → Seating settings.' : '“Maybe” guests do not get a seat.'} />

      {showAdd && (
        <Modal title="Add a guest" onClose={() => setShowAdd(false)}>
          <form
            className="form-stack"
            onSubmit={(e) => {
              e.preventDefault();
              const name = adding.name.trim();
              if (!name) return;
              const family = adding.family.trim() || name;
              const dups = guests.filter((g) => g.name.toLowerCase() === name.toLowerCase() && g.family.toLowerCase() === family.toLowerCase()).length;
              let id = stableGuestId(name, family, dups);
              while (guests.some((g) => g.id === id)) id = `${id}x`;
              P.updateInput((i) => ({ ...i, guests: [...i.guests, { id, name, family, side: 'both', tags: adding.tags, rsvp: 'yes' }] }));
              P.toast('success', `${name} added.`);
              setAdding({ name: '', family: adding.family, tags: [] });
            }}
          >
            <label>Name<input required maxLength={120} value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} autoFocus /></label>
            <label>Family or household<input maxLength={120} value={adding.family} onChange={(e) => setAdding({ ...adding, family: e.target.value })} placeholder="Guests in the same family sit together" /></label>
            <fieldset className="tags">
              <legend>Needs</legend>
              {GUEST_TAGS.map((t) => (
                <label key={t} className="check">
                  <input type="checkbox" checked={adding.tags.includes(t)} onChange={(e) => setAdding({ ...adding, tags: e.target.checked ? [...adding.tags, t] : adding.tags.filter((x) => x !== t) })} />
                  {TAG_LABEL[t]}
                </label>
              ))}
            </fieldset>
            <div className="row end">
              <button type="button" className="ghost" onClick={() => setShowAdd(false)}>Done</button>
              <button type="submit" className="primary">Add guest</button>
            </div>
          </form>
        </Modal>
      )}

      {preview && (
        <Modal title="Import preview" onClose={() => setPreview(null)} wide>
          <p>
            <b>{preview.stats.accepted}</b> of {preview.stats.rows} rows can be imported ({preview.stats.attending} attending). {preview.stats.rejected > 0 && <b className="bad-text">{preview.stats.rejected} rows will be skipped.</b>}
          </p>
          {preview.errors.length > 0 && (
            <div className="callout bad">
              <h3>Rows that will be skipped</h3>
              <ul>
                {preview.errors.slice(0, 30).map((e, k) => (
                  <li key={k}>Line {e.line}{e.field ? ` (${e.field})` : ''}: {e.message}</li>
                ))}
              </ul>
            </div>
          )}
          {preview.warnings.length > 0 && (
            <div className="callout warn">
              <h3>Imported with a fix — please check</h3>
              <ul>
                {preview.warnings.slice(0, 30).map((e, k) => (
                  <li key={k}>Line {e.line}{e.field ? ` (${e.field})` : ''}: {e.message}</li>
                ))}
                {preview.warnings.length > 30 && <li>…and {preview.warnings.length - 30} more</li>}
              </ul>
            </div>
          )}
          {preview.guests.length > 0 && (
            <table className="grid small">
              <thead>
                <tr><th>Name</th><th>Family</th><th>Tags</th><th>RSVP</th></tr>
              </thead>
              <tbody>
                {preview.guests.slice(0, 8).map((g) => (
                  <tr key={g.id}><td>{g.name}</td><td>{g.family}</td><td>{g.tags.join(', ')}</td><td>{g.rsvp}</td></tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="muted small">Re-importing the same list keeps existing seats and rules. {P.published ? 'The published plan does not change until you publish again.' : ''}</p>
          <div className="row end">
            <button type="button" className="ghost" onClick={() => setPreview(null)}>Cancel</button>
            <button type="button" className="secondary" disabled={!preview.guests.length} onClick={() => applyImport('merge')}>Merge (update matching, add new)</button>
            <button type="button" className="primary" disabled={!preview.guests.length} onClick={() => applyImport('replace')}>Replace guest list</button>
          </div>
        </Modal>
      )}
    </section>
  );
}
