import { useMemo, useState } from 'react';
import type { Planner } from '../lib/usePlanner';
import type { SolveInput, Table, Zone } from '../../shared/types';
import { comfortOf, generateHall, generateVenue, tableXY, isVerifiedAccessible, CELL_W, CELL_H, MARGIN_X, STAGE_H } from '../../shared/venue';
import { FloorPlan, ZoneLegend } from '../components/FloorPlan';

export function VenueStep({ P, next }: { P: Planner; next: () => void }) {
  const input = P.event!.input;
  const venue = input.venue;
  const [sel, setSel] = useState<string | null>(null);
  const [feat, setFeat] = useState<string | null>(null);
  const [radius, setRadius] = useState(true);
  const [layout, setLayout] = useState({ count: input.tables.length, cap: input.tables[0]?.capacity ?? 10, perRow: Math.max(1, ...input.tables.map((t) => t.col + 1)) });

  const table = input.tables.find((t) => t.id === sel) ?? null;
  const feature = venue?.features.find((f) => f.id === feat) ?? null;
  const zones = useMemo(() => {
    const z = { warm: 0, normal: 0, draughty: 0, closed: 0, verified: 0, unverified: 0, seats: 0 };
    for (const t of input.tables) {
      if (t.active === false) {
        z.closed++;
        continue;
      }
      z[venue ? comfortOf(t, venue).zone : t.zone]++;
      z.seats += t.capacity;
      if (t.accessible) isVerifiedAccessible(t) ? z.verified++ : z.unverified++;
    }
    return z;
  }, [input.tables, venue]);

  const setTable = (id: string, patch: Partial<Table>) => P.updateInput((i) => ({ ...i, tables: i.tables.map((t) => (t.id === id ? { ...t, ...patch } : t)) }));
  const setVenue = (fn: (v: NonNullable<SolveInput['venue']>) => NonNullable<SolveInput['venue']>) => P.updateInput((i) => (i.venue ? { ...i, venue: fn(i.venue) } : i));
  const setSettings = (patch: Partial<SolveInput['settings']>) => P.updateInput((i) => ({ ...i, settings: { ...i.settings, ...patch } }));

  const assignedTo = (tid: string) => (P.latest ? Object.values(P.latest.assignment).filter((x) => x === tid).length : 0);

  return (
    <section className="step" aria-labelledby="h-venue">
      <div className="step-head">
        <div>
          <h1 id="h-venue">2 · Venue & winter comfort</h1>
          <p className="muted">Drag tables and heaters, or select one and use the arrow keys. Comfort is a <b>relative estimate (0–100)</b> from heaters, the entrance draught and cover — not a temperature. Accessible tables count for wheelchair users only after someone <b>verifies the route on site</b>.</p>
        </div>
        <button type="button" className="primary" onClick={next}>Continue to rules →</button>
      </div>

      <div className="kpis">
        <span><b>{zones.warm}</b> warm</span>
        <span><b>{zones.normal}</b> normal</span>
        <span><b>{zones.draughty}</b> draughty</span>
        {zones.closed > 0 && <span><b>{zones.closed}</b> closed</span>}
        <span><b>{zones.seats}</b> seats</span>
        <span><b>{zones.verified}</b> verified accessible</span>
        {zones.unverified > 0 && <span className="warn-text"><b>{zones.unverified}</b> accessible but unverified</span>}
      </div>

      <div className="venue-layout">
        <div className="map-col">
          <div className="toolbar">
            <button
              type="button"
              onClick={() =>
                P.updateInput((i) => {
                  const n = i.tables.length + 1;
                  let k = n;
                  while (i.tables.some((t) => t.id === `T${k}`)) k++;
                  const maxRow = Math.max(0, ...i.tables.map((t) => t.row));
                  const t: Table = { id: `T${k}`, name: `Table ${k}`, capacity: layout.cap, zone: 'normal', nearStage: false, accessible: false, accessVerified: false, wheelchairSpaces: 0, active: true, covered: true, row: maxRow + 1, col: 0, x: MARGIN_X, y: STAGE_H + 80 + (maxRow + 1) * CELL_H };
                  setSel(t.id);
                  return { ...i, tables: [...i.tables, t] };
                })
              }
            >
              ➕ Table
            </button>
            {venue && (
              <button
                type="button"
                onClick={() =>
                  setVenue((v) => {
                    let k = v.features.filter((f) => f.type === 'heater').length + 1;
                    while (v.features.some((f) => f.id === `H${k}`)) k++;
                    setFeat(`H${k}`);
                    return { ...v, features: [...v.features, { id: `H${k}`, type: 'heater', x: v.width / 2, y: v.height / 2, radius: 280, active: true, label: `Heater ${k}` }] };
                  })
                }
              >
                ➕ Heater
              </button>
            )}
            {!venue && (
              <button type="button" onClick={() => P.updateInput((i) => ({ ...i, venue: generateVenue(i.tables) }))}>Add comfort model (heaters + entrance)</button>
            )}
            <label className="check">
              <input type="checkbox" checked={radius} onChange={(e) => setRadius(e.target.checked)} /> Show heater/draught reach
            </label>
            {venue && (
              <label className="check">
                <input type="checkbox" checked={venue.openAir} onChange={(e) => setVenue((v) => ({ ...v, openAir: e.target.checked }))} /> Open-air lawn
              </label>
            )}
          </div>
          <FloorPlan
            tables={input.tables}
            venue={venue}
            mode="edit"
            selected={sel}
            onSelect={(id) => {
              setSel(id);
              setFeat(null);
            }}
            selectedFeature={feat}
            onSelectFeature={(id) => {
              setFeat(id);
              setSel(null);
            }}
            onMoveTable={(id, x, y) => setTable(id, { x, y })}
            onMoveFeature={(id, x, y) => setVenue((v) => ({ ...v, features: v.features.map((f) => (f.id === id ? { ...f, x, y } : f)) }))}
            showRadius={radius}
            ariaLabel="Editable venue floor plan"
          />
          <ZoneLegend />
        </div>

        <aside className="inspector" aria-label="Inspector">
          {table && (
            <div className="card">
              <h2>{table.name}</h2>
              {venue && table.active !== false && <Comfort t={table} v={venue} />}
              <label>Name<input value={table.name} maxLength={60} onChange={(e) => setTable(table.id, { name: e.target.value || table.id })} /></label>
              <label>Seats<input type="number" min={0} max={50} value={table.capacity} onChange={(e) => setTable(table.id, { capacity: Math.max(0, Math.min(50, Math.round(+e.target.value || 0))) })} /></label>
              <label className="check"><input type="checkbox" checked={table.active !== false} onChange={(e) => setTable(table.id, { active: e.target.checked })} /> Open (uncheck to close this table)</label>
              <label className="check"><input type="checkbox" checked={table.nearStage} onChange={(e) => setTable(table.id, { nearStage: e.target.checked })} /> Near the stage</label>
              {venue?.openAir && <label className="check"><input type="checkbox" checked={table.covered !== false} onChange={(e) => setTable(table.id, { covered: e.target.checked })} /> Under cover (shamiana)</label>}
              <label>
                Zone
                <select value={table.zoneOverride ?? 'auto'} onChange={(e) => setTable(table.id, { zoneOverride: e.target.value === 'auto' ? null : (e.target.value as Zone), zone: e.target.value === 'auto' ? table.zone : (e.target.value as Zone) })}>
                  <option value="auto">{venue ? 'Automatic (from comfort estimate)' : `As set (${table.zone})`}</option>
                  <option value="warm">Warm — planner override</option>
                  <option value="normal">Normal — planner override</option>
                  <option value="draughty">Draughty — planner override</option>
                </select>
              </label>
              <fieldset>
                <legend>Accessibility</legend>
                <label className="check"><input type="checkbox" checked={table.accessible} onChange={(e) => setTable(table.id, { accessible: e.target.checked, wheelchairSpaces: e.target.checked ? table.wheelchairSpaces || 2 : 0, accessVerified: e.target.checked ? table.accessVerified : false })} /> Has a wheelchair space</label>
                {table.accessible && (
                  <>
                    <label>Wheelchair spaces<input type="number" min={1} max={10} value={table.wheelchairSpaces ?? 2} onChange={(e) => setTable(table.id, { wheelchairSpaces: Math.max(1, Math.min(10, Math.round(+e.target.value || 1))) })} /></label>
                    <label className="check verify">
                      <input type="checkbox" checked={table.accessVerified === true} onChange={(e) => setTable(table.id, { accessVerified: e.target.checked })} />
                      Someone checked on site: step-free route and a clear space at this table
                    </label>
                    {!table.accessVerified && <p className="small warn-text">Not used for wheelchair users until verified.</p>}
                  </>
                )}
              </fieldset>
              <p className="small muted">{assignedTo(table.id)} guest(s) assigned here in the latest plan.</p>
              <button
                type="button"
                className="danger"
                onClick={() => {
                  if (!confirm(`Remove ${table.name}? Guests seated there will need re-seating, and rules locking guests to it are removed.`)) return;
                  P.updateInput((i) => ({ ...i, tables: i.tables.filter((t) => t.id !== table.id), constraints: i.constraints.filter((c) => !(c.type === 'pin' && c.table === table.id)) }));
                  setSel(null);
                }}
              >
                Remove table
              </button>
            </div>
          )}
          {feature && (
            <div className="card">
              <h2>{feature.label ?? feature.id}</h2>
              <p className="small muted">{feature.type === 'heater' ? 'Heaters raise the comfort estimate of tables within reach.' : 'Entrances lower comfort nearby (cold draught).'}</p>
              <label className="check">
                <input type="checkbox" checked={feature.active} onChange={(e) => setVenue((v) => ({ ...v, features: v.features.map((f) => (f.id === feature.id ? { ...f, active: e.target.checked } : f)) }))} />
                {feature.type === 'heater' ? 'Heater working' : 'Entrance open'}
              </label>
              <label>
                Reach (venue units)
                <input type="range" min={100} max={700} step={10} value={feature.radius} onChange={(e) => setVenue((v) => ({ ...v, features: v.features.map((f) => (f.id === feature.id ? { ...f, radius: +e.target.value } : f)) }))} />
                <span className="small">{feature.radius}</span>
              </label>
              {feature.type === 'heater' && (
                <button type="button" className="danger" onClick={() => (setVenue((v) => ({ ...v, features: v.features.filter((f) => f.id !== feature.id) })), setFeat(null))}>
                  Remove heater
                </button>
              )}
            </div>
          )}
          {!table && !feature && <div className="card muted">Select a table or heater on the map to inspect it.</div>}

          <details className="card">
            <summary>Rebuild layout</summary>
            <p className="small">Replaces all tables with a generated grid. Heaters are re-placed. Existing plans become out of date.</p>
            <div className="grid3">
              <label>Tables<input type="number" min={1} max={300} value={layout.count} onChange={(e) => setLayout({ ...layout, count: Math.max(1, Math.min(300, +e.target.value || 1)) })} /></label>
              <label>Seats<input type="number" min={1} max={50} value={layout.cap} onChange={(e) => setLayout({ ...layout, cap: Math.max(1, Math.min(50, +e.target.value || 1)) })} /></label>
              <label>Per row<input type="number" min={1} max={20} value={layout.perRow} onChange={(e) => setLayout({ ...layout, perRow: Math.max(1, Math.min(20, +e.target.value || 1)) })} /></label>
            </div>
            <button
              type="button"
              onClick={() => {
                if (!confirm('Replace all tables? Table locks will be removed.')) return;
                const tables = generateHall(layout.count, layout.cap, layout.perRow, { verifiedAccess: false });
                P.updateInput((i) => ({ ...i, tables, venue: generateVenue(tables, { heaters: Math.max(2, Math.round(layout.count / 7)), openAir: i.venue?.openAir }), constraints: i.constraints.filter((c) => c.type !== 'pin') }));
                setSel(null);
              }}
            >
              Rebuild
            </button>
            <p className="small muted">New accessible tables start <b>unverified</b>.</p>
          </details>

          <details className="card" open>
            <summary>Seating settings</summary>
            <label className="check"><input type="checkbox" checked={input.settings.includeMaybe} onChange={(e) => setSettings({ includeMaybe: e.target.checked })} /> Reserve seats for “maybe” RSVPs</label>
            <label className="check"><input type="checkbox" checked={input.settings.keepFamiliesTogether} onChange={(e) => setSettings({ keepFamiliesTogether: e.target.checked })} /> Keep families together where possible</label>
            <label>Seats taken by a wheelchair user<input type="number" min={1} max={4} value={input.settings.wheelchairSeats} onChange={(e) => setSettings({ wheelchairSeats: Math.max(1, Math.min(4, Math.round(+e.target.value || 1))) })} /></label>
            <label>
              Search effort
              <select value={input.settings.effort} onChange={(e) => setSettings({ effort: +e.target.value })}>
                <option value={1}>Quick</option>
                <option value={2}>Normal</option>
                <option value={4}>Thorough</option>
              </select>
            </label>
          </details>
        </aside>
      </div>
    </section>
  );
}

function Comfort({ t, v }: { t: Table; v: NonNullable<SolveInput['venue']> }) {
  const c = comfortOf(t, v);
  const { x, y } = tableXY(t);
  return (
    <div className={`comfort ${c.zone}`}>
      <div className="score">
        <b>{c.score}</b>/100 <span>{c.zone}{c.overridden ? ' (planner override)' : ''}</span>
      </div>
      <ul className="small">
        <li>Base {c.factors.base}</li>
        {c.factors.openAir !== 0 && <li>Open air {c.factors.openAir}</li>}
        <li>Entrance draught {c.factors.entrance}</li>
        <li>Heaters +{c.factors.heaters}{c.nearestHeaterId ? ` (nearest ${c.nearestHeaterId})` : ''}</li>
      </ul>
      <p className="small muted">Estimate only. Position {Math.round(x / CELL_W * 10) / 10}, {Math.round(y / CELL_H * 10) / 10} (table widths).</p>
    </div>
  );
}
