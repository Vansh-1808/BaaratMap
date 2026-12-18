import { useMemo, useRef, useState } from 'react';
import type { Planner } from '../lib/usePlanner';
import type { Guest, GuestTag } from '../../shared/types';
import { GUEST_TAGS } from '../../shared/types';
import { CSV_TEMPLATE, guestsToCsv, importGuestsCsv, stableGuestId, type CsvImport } from '../../shared/csv';
import { Modal } from '../components/common';
import { download } from '../lib/download';

const TAG_LABEL: Record<GuestTag, string> = { elder: 'Elder', wheelchair: 'Wheelchair', vip: 'VIP', kid: 'Child' };
const PAGE = 50;

export function GuestsStep({ P, next }: { P: Planner; next: () => void }) {
  const guests = P.event!.input.guests;
  const [q, setQ] = useState('');
  const [rsvp, setRsvp] = useState<'all' | Guest['rsvp']>('all');
  const [tag, setTag] = useState<'all' | GuestTag>('all');
  const [page, setPage] = useState(0);
  const [preview, setPreview] = useState<CsvImport | null>(null);
  const [adding, setAdding] = useState({ name: '', family: '', tags: [] as GuestTag[] });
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

  return (
    <section className="step" aria-labelledby="h-guests">
      <div className="step-head">
        <div>
          <h1 id="h-guests">1 · Guests</h1>
          <p className="muted">Import or edit the guest list. Tags drive comfort and accessibility: <b>elder</b> prefers warm seats, <b>wheelchair</b> needs a verified accessible table (counts as {P.event!.input.settings.wheelchairSeats} seats).</p>
        </div>
        <button type="button" className="primary" onClick={next}>Continue to venue →</button>
      </div>

      <div className="kpis" aria-label="Guest counts">
        <span><b>{counts.yes}</b> yes</span>
        <span><b>{counts.maybe}</b> maybe</span>
        <span><b>{counts.no}</b> declined</span>
        <span><b>{counts.families.size}</b> families</span>
        <span><b>{counts.elder}</b> elders</span>
        <span><b>{counts.wheelchair}</b> wheelchair users</span>
        <span className="muted">“Maybe” guests {P.event!.input.settings.includeMaybe ? 'get' : 'do not get'} a seat (change in Venue → settings)</span>
      </div>

      <div className="toolbar">
        <button type="button" onClick={() => fileRef.current?.click()}>⬆ Import CSV…</button>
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
        <button type="button" onClick={() => download('guest-template.csv', CSV_TEMPLATE, 'text/csv')}>CSV template</button>
        <button type="button" onClick={() => download('guests.csv', guestsToCsv(guests), 'text/csv')} disabled={!guests.length}>Export guests</button>
        <span className="grow" />
        <label className="inline">
          <span className="sr-only">Search guests</span>
          <input type="search" placeholder="Search name or family…" value={q} onChange={(e) => (setQ(e.target.value), setPage(0))} />
        </label>
        <label className="inline">
          RSVP
          <select value={rsvp} onChange={(e) => (setRsvp(e.target.value as typeof rsvp), setPage(0))}>
            <option value="all">All</option>
            <option value="yes">Yes</option>
            <option value="maybe">Maybe</option>
            <option value="no">Declined</option>
          </select>
        </label>
        <label className="inline">
          Tag
          <select value={tag} onChange={(e) => (setTag(e.target.value as typeof tag), setPage(0))}>
            <option value="all">All</option>
            {GUEST_TAGS.map((t) => (
              <option key={t} value={t}>{TAG_LABEL[t]}</option>
            ))}
          </select>
        </label>
      </div>

      <details className="card add-guest">
        <summary>➕ Add a guest</summary>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            const name = adding.name.trim();
            if (!name) return;
            const family = adding.family.trim() || name;
            const dups = guests.filter((g) => g.name.toLowerCase() === name.toLowerCase() && g.family.toLowerCase() === family.toLowerCase()).length;
            let id = stableGuestId(name, family, dups);
            while (guests.some((g) => g.id === id)) id = `${id}x`;
            P.updateInput((i) => ({ ...i, guests: [...i.guests, { id, name, family, side: 'both', tags: adding.tags, rsvp: 'yes' }] }));
            setAdding({ name: '', family: adding.family, tags: [] });
          }}
        >
          <label>Name<input required maxLength={120} value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} /></label>
          <label>Family / household<input maxLength={120} value={adding.family} onChange={(e) => setAdding({ ...adding, family: e.target.value })} /></label>
          <fieldset className="tags">
            <legend>Tags</legend>
            {GUEST_TAGS.map((t) => (
              <label key={t} className="check">
                <input type="checkbox" checked={adding.tags.includes(t)} onChange={(e) => setAdding({ ...adding, tags: e.target.checked ? [...adding.tags, t] : adding.tags.filter((x) => x !== t) })} />
                {TAG_LABEL[t]}
              </label>
            ))}
          </fieldset>
          <button type="submit" className="primary">Add</button>
        </form>
      </details>

      {guests.length === 0 ? (
        <div className="empty">No guests yet. Import a CSV (download the template first) or add guests above.</div>
      ) : (
        <>
          <table className="grid" aria-label="Guest list">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Family</th>
                <th scope="col">Tags</th>
                <th scope="col">RSVP</th>
                <th scope="col"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {shown.map((g) => (
                <tr key={g.id} className={g.rsvp === 'no' ? 'declined' : ''}>
                  <td>{g.name}</td>
                  <td className="muted">{g.family}</td>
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
                    <select aria-label={`RSVP for ${g.name}`} value={g.rsvp} onChange={(e) => edit(g.id, { rsvp: e.target.value as Guest['rsvp'] })}>
                      <option value="yes">Yes</option>
                      <option value="maybe">Maybe</option>
                      <option value="no">No</option>
                    </select>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="icon danger"
                      aria-label={`Remove ${g.name}`}
                      onClick={() => confirm(`Remove ${g.name} from the list? (Setting RSVP to “No” keeps them on record.)`) && P.updateInput((i) => ({ ...i, guests: i.guests.filter((x) => x.id !== g.id), constraints: i.constraints.filter((c) => (c.type === 'apart' || c.type === 'together' ? c.a !== g.id && c.b !== g.id : c.guest !== g.id)) }))}
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="pager">
            <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>‹ Prev</button>
            <span>
              {filtered.length ? page * PAGE + 1 : 0}–{Math.min(filtered.length, (page + 1) * PAGE)} of {filtered.length}
            </span>
            <button type="button" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>Next ›</button>
          </div>
        </>
      )}

      {preview && (
        <Modal title="Import preview" onClose={() => setPreview(null)} wide>
          <p>
            <b>{preview.stats.accepted}</b> of {preview.stats.rows} rows can be imported ({preview.stats.attending} attending). {preview.stats.rejected > 0 && <b className="bad-text">{preview.stats.rejected} rows rejected.</b>}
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
          <p className="muted small">Guest ids are derived from name + family, so re-importing the same list keeps existing seats and rules. {P.published ? 'The published plan is not changed until you solve and publish again.' : ''}</p>
          <div className="row end">
            <button type="button" onClick={() => setPreview(null)}>Cancel</button>
            <button type="button" disabled={!preview.guests.length} onClick={() => applyImport('merge')}>Merge (update matching, add new)</button>
            <button type="button" className="primary" disabled={!preview.guests.length} onClick={() => applyImport('replace')}>Replace guest list</button>
          </div>
        </Modal>
      )}
    </section>
  );
}
