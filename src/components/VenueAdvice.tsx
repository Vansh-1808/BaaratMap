import { useMemo, useState } from 'react';
import type { Planner } from '../lib/usePlanner';
import type { SolveInput } from '../../shared/types';
import { addTables, capacityReport, rebuildTables, SPARE } from '../../shared/capacity';
import { generateChairVenue, isChairMode, suggestSpaces, withChairLayout } from '../../shared/chairs';
import { isVerifiedAccessible, wheelchairSpacesOf } from '../../shared/venue';
import { Icon } from './Icon';
import { Section } from './Layout';
import { Modal } from './common';

/** Who needs seats, what the venue offers, and a suggestion. Nothing changes until the planner presses a button. */
export function CapacitySection({ P }: { P: Planner }) {
  const input = P.event!.input;
  const c = useMemo(() => capacityReport(input), [input]);
  const chair = c.mode === 'chair';
  const short = c.blockers.length > 0;
  if (!c.unitsNeeded) return null;
  const want = Math.max(0, c.recommended.units - c.unitsAvailable);
  const perRow = input.seating?.chairs?.perRow ?? 1;
  const more = Math.ceil(want / (chair ? perRow : c.recommended.tables.seats));
  const r = c.recommended;
  const full = chair ? `${r.chairs.rows} rows of ${r.chairs.perRow} chairs with ${r.chairs.aisles} aisle${r.chairs.aisles === 1 ? '' : 's'}` : `${r.tables.count} tables of ${r.tables.seats}`;
  const apply = (fn: (i: SolveInput) => SolveInput, done: string) => {
    P.updateInput(fn);
    P.toast('success', done);
  };
  return (
    <Section title={short ? 'Capacity check: something is short' : c.advice.length ? 'Capacity check: a suggestion' : 'Capacity check: enough seats'} tone={short ? 'bad' : c.advice.length ? 'warn' : undefined} defaultOpen={short}>
      <dl className="metrics compact" aria-label="Capacity">
        <Num k="Confirmed guests" v={c.confirmed} />
        <Num k="Maybe guests" v={c.maybe} sub={c.maybeIncluded ? 'seats reserved for them' : 'not counted'} />
        <Num k="Seats needed" v={c.unitsNeeded} sub={c.wheelchairExtra ? `includes ${c.wheelchairExtra} for wheelchair clearance` : undefined} />
        <Num k="Seats available" v={c.unitsAvailable} sub={c.spare < 0 ? `${-c.spare} short` : `${c.spare} spare`} tone={c.spare < 0 ? 'bad' : 'ok'} />
        <Num k="Wheelchair spaces" v={`${c.verifiedSpaces}/${c.wheelchairUsers}`} sub={`verified / needed${c.unverifiedSpaces ? ` · ${c.unverifiedSpaces} not verified` : ''}`} tone={c.shortSpaces ? 'bad' : 'ok'} />
      </dl>
      {c.blockers.length > 0 && (
        <div className="callout bad">
          <b>Not everyone can be seated yet.</b>
          <ul>{c.blockers.map((b, k) => <li key={k}>{b}</li>)}</ul>
        </div>
      )}
      {c.advice.length > 0 && <ul className="notes">{c.advice.map((a, k) => <li key={k}>{a}</li>)}</ul>}
      <p className="small muted">
        Suggested for this guest list: <b>{full}</b>, about {Math.round(SPARE * 100)}% spare for late guests. This is a suggestion; your venue may need something else.
      </p>
      <div className="row wrap">
        {more > 0 && (
          <button
            type="button"
            className="secondary small"
            onClick={() =>
              chair
                ? apply((i) => withChairLayout(i, { ...i.seating!.chairs!, rows: i.seating!.chairs!.rows + more }), `Added ${more} row${more === 1 ? '' : 's'}.`)
                : apply((i) => addTables(i, more, r.tables.seats), `Added ${more} table${more === 1 ? '' : 's'} behind the last row.`)
            }
          >
            <Icon name="plus" size={16} /> Add {more} {chair ? 'row' : 'table'}{more === 1 ? '' : 's'}
          </button>
        )}
        <button
          type="button"
          className="ghost small"
          onClick={() => {
            if (!confirm(`Replace the current ${chair ? 'chair layout' : 'tables'} with ${full}? Heaters are re-placed, ${chair ? 'chair' : 'table'} locks are removed, and every wheelchair space has to be checked again.`)) return;
            apply((i) => {
              const constraints = i.constraints.filter((x) => x.type !== 'pin');
              if (!chair) return { ...rebuildTables(i, r.tables), constraints };
              return { ...i, constraints, seating: { ...i.seating, mode: 'chair', chairs: r.chairs }, venue: generateChairVenue(r.chairs, { openAir: i.venue?.openAir }) };
            }, 'Suggested layout applied. Check the wheelchair spaces on site.');
          }}
        >
          Use the suggested layout
        </button>
      </div>
    </Section>
  );
}

function Num({ k, v, sub, tone }: { k: string; v: string | number; sub?: string; tone?: 'ok' | 'bad' }) {
  return (
    <div className={`metric ${tone ?? ''}`}>
      <dt>{k}</dt>
      <dd>{v}{sub && <small>{sub}</small>}</dd>
    </div>
  );
}

/** Bulk verify / un-verify. The planner confirms what was checked; the software never certifies a space itself. */
export function AccessSection({ P, spaces, setSpaces }: { P: Planner; spaces: Array<{ id: string; name: string; spaces: number; verified: boolean }>; setSpaces: (ids: string[], verified: boolean) => void }) {
  const input = P.event!.input;
  const c = useMemo(() => capacityReport(input), [input]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [asking, setAsking] = useState(false);
  const [checked, setChecked] = useState(false);
  const chair = isChairMode(input);
  const live = spaces.filter((s) => picked.has(s.id));
  const toVerify = live.filter((s) => !s.verified);
  const toUnverify = live.filter((s) => s.verified);
  const after = c.verifiedSpaces + toVerify.reduce((n, s) => n + s.spaces, 0);
  const pick = (xs: typeof spaces) => setPicked(new Set(xs.map((s) => s.id)));
  const missing = c.wheelchairUsers - c.verifiedSpaces - c.unverifiedSpaces;
  return (
    <Section title="Wheelchair spaces" count={spaces.length} tone={c.shortSpaces ? 'bad' : undefined} defaultOpen={c.shortSpaces > 0}>
      <p aria-live="polite">
        <b>{c.verifiedSpaces}</b> verified space{c.verifiedSpaces === 1 ? '' : 's'} for <b>{c.wheelchairUsers}</b> wheelchair user{c.wheelchairUsers === 1 ? '' : 's'}.{' '}
        {c.shortSpaces ? <span className="bad-text">{c.shortSpaces} more needed.</span> : <span className="ok-text">Enough for everyone.</span>}
        {c.unverifiedSpaces > 0 && <> {c.unverifiedSpaces} planned but not verified, so not used yet.</>}
      </p>
      {spaces.length > 0 && (
        <>
          <div className="row wrap">
            <button type="button" className="ghost small" onClick={() => pick(spaces.filter((s) => !s.verified))}>Select all not verified</button>
            <button type="button" className="ghost small" onClick={() => pick(spaces)}>Select all</button>
            <button type="button" className="ghost small" onClick={() => pick([])} disabled={!live.length}>Clear</button>
          </div>
          <ul className="access-list" aria-label={chair ? 'Wheelchair spaces' : 'Tables with wheelchair spaces'}>
            {spaces.map((s) => (
              <li key={s.id}>
                <label className={`check ${s.verified ? 'ok' : ''}`}>
                  <input type="checkbox" checked={picked.has(s.id)} onChange={(e) => setPicked((x) => { const n = new Set(x); if (e.target.checked) n.add(s.id); else n.delete(s.id); return n; })} />
                  {s.name} <span className="small muted">{s.verified ? '♿✓ verified' : '♿? not verified'}{chair ? '' : ` · ${s.spaces}`}</span>
                </label>
              </li>
            ))}
          </ul>
          <div className="row wrap">
            <button type="button" className="primary small" disabled={!toVerify.length} onClick={() => (setChecked(false), setAsking(true))}>
              Mark {toVerify.length || ''} as verified…
            </button>
            <button type="button" className="secondary small" disabled={!toUnverify.length} onClick={() => (setSpaces(toUnverify.map((s) => s.id), false), pick([]), P.toast('info', `${toUnverify.length} no longer verified. Wheelchair users will not be seated there.`))}>
              Remove verification ({toUnverify.length})
            </button>
          </div>
        </>
      )}
      {chair && missing > 0 && (
        <button
          type="button"
          className="secondary small"
          onClick={() =>
            P.updateInput((i) => {
              const l = i.seating!.chairs!;
              const add = suggestSpaces(l, l.accessible.length + missing).filter((n) => !l.accessible.includes(n)).slice(0, missing);
              return withChairLayout(i, { ...l, accessible: [...l.accessible, ...add] });
            })
          }
        >
          <Icon name="plus" size={16} /> Plan {missing} more space{missing === 1 ? '' : 's'} beside the aisles
        </button>
      )}
      {asking && (
        <Modal title={`Verify ${toVerify.length} ${chair ? 'wheelchair space' : 'table'}${toVerify.length === 1 ? '' : 's'}`} onClose={() => setAsking(false)}>
          <p>{toVerify.map((s) => s.name).join(', ')}</p>
          <div className="callout warn">
            <b>Only a person at the venue can check this.</b> For each one, someone must have walked the route from the entrance and confirmed that it is step-free, wide enough, and has a clear space for a wheelchair.
          </div>
          <p className="small">After this, {after} verified space{after === 1 ? '' : 's'} for {c.wheelchairUsers} wheelchair user{c.wheelchairUsers === 1 ? '' : 's'}.</p>
          <label className="check">
            <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} /> I confirm the routes and spaces at all {toVerify.length} were physically checked.
          </label>
          <div className="row end">
            <button type="button" className="ghost" onClick={() => setAsking(false)}>Cancel</button>
            <button type="button" className="primary" disabled={!checked} onClick={() => (setSpaces(toVerify.map((s) => s.id), true), pick([]), setAsking(false), P.toast('success', `${toVerify.length} marked as verified.`))}>
              Mark as verified
            </button>
          </div>
        </Modal>
      )}
    </Section>
  );
}

export function accessSpaces(input: SolveInput) {
  if (isChairMode(input)) {
    const l = input.seating!.chairs!;
    const v = new Set(l.verified);
    return l.accessible.map((n) => ({ id: n, name: n, spaces: 1, verified: v.has(n) }));
  }
  return input.tables.filter((t) => t.accessible && t.active !== false).map((t) => ({ id: t.id, name: t.name, spaces: wheelchairSpacesOf(t), verified: isVerifiedAccessible(t) }));
}
