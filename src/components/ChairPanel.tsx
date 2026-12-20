import { useEffect, useState } from 'react';
import type { Planner } from '../lib/usePlanner';
import type { ChairLayout } from '../../shared/types';
import { isAisleSeat, rowLabel, tidyLayout, withChairLayout, chairName, type Chair } from '../../shared/chairs';
import { LIMITS } from '../../shared/types';

export type ChairTool = 'select' | 'unavailable' | 'reserved' | 'accessible';
export const CHAIR_TOOLS: Array<{ k: ChairTool; label: string }> = [
  { k: 'select', label: 'Select' },
  { k: 'unavailable', label: 'Unavailable' },
  { k: 'reserved', label: 'Reserved' },
  { k: 'accessible', label: 'Wheelchair' },
];

const toggled = (xs: string[], n: string) => (xs.includes(n) ? xs.filter((x) => x !== n) : [...xs, n]);

export function editLayout(P: Planner, fn: (l: ChairLayout) => ChairLayout) {
  P.updateInput((i) => withChairLayout(i, fn(i.seating!.chairs!)));
}

/** Toggle one mark on a chair. New wheelchair spaces always start unverified. */
export function markChair(P: Planner, c: Chair, tool: Exclude<ChairTool, 'select'>) {
  if (tool === 'accessible' && !c.accessible && !isAisleSeat(c)) return P.toast('info', 'A wheelchair space has to be beside an aisle or a side walkway. Choose the first or last chair of a section.');
  editLayout(P, (l) => {
    const next = { ...l, [tool]: toggled(l[tool], c.name) };
    if (tool === 'reserved') next.unavailable = next.unavailable.filter((n) => n !== c.name);
    return next;
  });
}

export function ChairCard({ P, chair, who }: { P: Planner; chair: Chair; who?: string }) {
  const l = P.event!.input.seating!.chairs!;
  const row = Array.from({ length: l.perRow }, (_, k) => chairName(chair.row, k));
  const rowClosed = row.every((n) => l.unavailable.includes(n));
  return (
    <>
      <label className="check"><input type="checkbox" checked={chair.active === false} onChange={() => markChair(P, chair, 'unavailable')} /> Unavailable (broken, blocked or removed)</label>
      <label className="check"><input type="checkbox" checked={chair.reserved} disabled={chair.active === false} onChange={() => markChair(P, chair, 'reserved')} /> Reserved: kept empty unless a guest is locked here</label>
      <fieldset>
        <legend>Accessibility</legend>
        <label className="check"><input type="checkbox" checked={chair.accessible} disabled={!chair.accessible && !isAisleSeat(chair)} onChange={() => markChair(P, chair, 'accessible')} /> Wheelchair space</label>
        {!isAisleSeat(chair) && <p className="small muted">Only chairs beside an aisle can be wheelchair spaces.</p>}
        {chair.accessible && (
          <label className="check verify">
            <input type="checkbox" checked={chair.accessVerified === true} onChange={() => editLayout(P, (x) => ({ ...x, verified: toggled(x.verified, chair.name) }))} />
            Checked on site: step-free route and a clear space
          </label>
        )}
        {chair.accessible && !chair.accessVerified && <p className="small warn-text">Wheelchair users are only seated here once this is checked.</p>}
      </fieldset>
      {who && <p className="small muted">In the latest plan: {who}.</p>}
      <button type="button" className="secondary small" onClick={() => editLayout(P, (x) => ({ ...x, unavailable: rowClosed ? x.unavailable.filter((n) => !row.includes(n)) : [...new Set([...x.unavailable, ...row])] }))}>
        {rowClosed ? 'Reopen' : 'Close'} all of row {rowLabel(chair.row)}
      </button>
    </>
  );
}

export function ChairLayoutForm({ P }: { P: Planner }) {
  const l = P.event!.input.seating!.chairs!;
  const [d, setD] = useState(l);
  useEffect(() => setD(l), [l.rows, l.perRow, l.aisles, l.aisleWidth, l.stage, l.nearRows, l.apartRows, l.apartChairs]); // eslint-disable-line react-hooks/exhaustive-deps
  const num = (k: 'rows' | 'perRow' | 'aisles' | 'aisleWidth' | 'nearRows' | 'apartRows' | 'apartChairs', label: string, min: number, max: number, step = 1) => (
    <label>
      {label}
      <input type="number" min={min} max={max} step={step} value={d[k]} onChange={(e) => setD({ ...d, [k]: Math.max(min, Math.min(max, step === 1 ? Math.round(+e.target.value || min) : +e.target.value || min)) })} />
    </label>
  );
  const total = d.rows * d.perRow;
  const shape = ['rows', 'perRow', 'aisles', 'aisleWidth', 'stage', 'nearRows', 'apartRows', 'apartChairs'] as const;
  const changed = shape.some((k) => d[k] !== l[k]);
  const problem = total > LIMITS.maxChairs ? `That is ${total} chairs; the most is ${LIMITS.maxChairs}.` : d.aisles >= d.perRow ? 'There are more aisles than chairs in a row.' : '';
  return (
    <details className="card" open>
      <summary>Chair layout</summary>
      <div className="chair-form">
      <div className="grid3">
        {num('rows', 'Rows', 1, LIMITS.maxChairRows)}
        {num('perRow', 'Chairs per row', 1, LIMITS.maxChairsPerRow)}
        {num('aisles', 'Aisles', 0, 8)}
        {num('aisleWidth', 'Aisle width (m)', 0.5, 6, 0.1)}
        <label>
          Stage
          <select value={d.stage} onChange={(e) => setD({ ...d, stage: e.target.value as ChairLayout['stage'] })}>
            <option value="left">Left</option>
            <option value="centre">Centre</option>
            <option value="right">Right</option>
          </select>
        </label>
        {num('nearRows', 'Front rows', 0, d.rows)}
      </div>
      <p className="small muted">“Front rows” count as near the stage. There is always a walkway on the left and right.</p>
      <div className="grid3">
        {num('apartRows', 'Rows apart', 1, 20)}
        {num('apartChairs', 'Chairs apart', 1, 40)}
      </div>
      <p className="small muted">Guests who must be kept apart sit at least {d.apartRows} row{d.apartRows === 1 ? '' : 's'} or {d.apartChairs} chair widths from each other.</p>
      {problem && <p className="bad-text small">{problem}</p>}
      <button
        type="button"
        className="primary"
        disabled={!changed || !!problem}
        onClick={() => {
          const next = tidyLayout({ ...l, ...Object.fromEntries(shape.map((k) => [k, d[k]])) } as ChairLayout);
          const lost = P.event!.input.constraints.filter((c) => c.type === 'pin').length - withChairLayout(P.event!.input, next).constraints.filter((c) => c.type === 'pin').length;
          const spaces = l.accessible.length - next.accessible.length;
          if ((lost || spaces) && !confirm(`This shape removes ${[lost && `${lost} chair lock(s)`, spaces && `${spaces} wheelchair space(s) that would no longer be beside an aisle`].filter(Boolean).join(' and ')}. Continue?`)) return;
          // the route to a space changes when the aisles do, so it has to be checked again
          const moved = next.perRow !== l.perRow || next.aisles !== l.aisles || next.aisleWidth !== l.aisleWidth;
          if (moved && next.verified.length) P.toast('info', 'The aisles changed, so the wheelchair spaces need to be checked on site again.');
          editLayout(P, () => (moved ? { ...next, verified: [] } : next));
        }}
      >
        Apply layout ({total} chairs)
      </button>
      </div>
    </details>
  );
}
