import { useMemo, useState } from 'react';
import type { Planner } from '../lib/usePlanner';
import type { SolveInput, Table, Zone } from '../../shared/types';
import { comfortOf, generateHall, generateVenue, tableXY, isVerifiedAccessible, CELL_W, CELL_H, MARGIN_X, STAGE_H } from '../../shared/venue';
import { capacityReport } from '../../shared/capacity';
import { chairGrid, isChairId, isChairMode, seatLabel, seatsOf, switchMode } from '../../shared/chairs';
import { AccessSection, accessSpaces, CapacitySection } from '../components/VenueAdvice';
import { CHAIR_TOOLS, ChairCard, ChairLayoutForm, editLayout, markChair, type ChairTool } from '../components/ChairPanel';
import { FloorPlan, ZoneLegend } from '../components/FloorPlan';
import { Icon } from '../components/Icon';
import { StepHeader, StepFooter, Stat } from '../components/Layout';

export function VenueStep({ P, next, back }: { P: Planner; next: () => void; back: () => void }) {
  const input = P.event!.input;
  const venue = input.venue;
  const [sel, setSel] = useState<string | null>(null);
  const [feat, setFeat] = useState<string | null>(null);
  const [radius, setRadius] = useState(true);
  const [panel, setPanel] = useState(true);
  const [layout, setLayout] = useState({ count: input.tables.length, cap: input.tables[0]?.capacity ?? 10, perRow: Math.max(1, ...input.tables.map((t) => t.col + 1)) });

  const chairMode = isChairMode(input);
  const seats = seatsOf(input);
  const [tool, setTool] = useState<ChairTool>('select');
  const chair = chairMode && sel ? (chairGrid(input.seating!.chairs!).chairs[chairGrid(input.seating!.chairs!).byId.get(sel) ?? -1] ?? null) : null;
  const pickSeat = (id: string | null) => {
    const c = chairMode && id ? chairGrid(input.seating!.chairs!).chairs[chairGrid(input.seating!.chairs!).byId.get(id)!] : null;
    if (c && tool !== 'select') return markChair(P, c, tool);
    setSel(id);
    setFeat(null);
  };
  const changeMode = (mode: 'table' | 'chair') => {
    if ((mode === 'chair') === chairMode) return;
    const to = mode === 'chair' ? 'chairs in rows' : 'tables';
    const from = chairMode ? 'chair' : 'table';
    const locks = input.constraints.filter((c) => c.type === 'pin' && isChairId(c.table) === chairMode).length;
    const effects = [
      P.latest && isChairMode(P.latest.input) === chairMode && `Version ${P.latest.versionNo} will be out of date, so you will need to generate a new plan.`,
      locks > 0 && `${locks} ${from} lock${locks === 1 ? '' : 's'} will be paused until you switch back.`,
      mode === 'chair' && !input.seating?.chairs && 'Wheelchair spaces in the new layout must be checked on site before they are used.',
    ].filter(Boolean);
    if (effects.length && !confirm(`Switch to ${to}?\n\n${effects.map((x) => `• ${x}`).join('\n')}\n\nYour ${from === 'chair' ? 'chair layout' : 'tables'}, guests and other rules are kept.${P.published ? ' Guests keep seeing the live version until you publish.' : ''}`)) return;
    P.updateInput((i) => switchMode(i, mode, capacityReport(i).recommended.chairs));
    setSel(null);
    setFeat(null);
  };
  const table = chairMode ? null : input.tables.find((t) => t.id === sel) ?? null;
  const feature = venue?.features.find((f) => f.id === feat) ?? null;
  const zones = useMemo(() => {
    const z = { warm: 0, normal: 0, draughty: 0, closed: 0, verified: 0, unverified: 0, seats: 0 };
    for (const t of seats) {
      if (t.active === false) {
        z.closed++;
        continue;
      }
      z[venue ? comfortOf(t, venue).zone : t.zone]++;
      z.seats += t.capacity;
      if (t.accessible) isVerifiedAccessible(t) ? z.verified++ : z.unverified++;
    }
    return z;
  }, [seats, venue]);

  const setTable = (id: string, patch: Partial<Table>) => P.updateInput((i) => ({ ...i, tables: i.tables.map((t) => (t.id === id ? { ...t, ...patch } : t)) }));
  const setVenue = (fn: (v: NonNullable<SolveInput['venue']>) => NonNullable<SolveInput['venue']>) => P.updateInput((i) => (i.venue ? { ...i, venue: fn(i.venue) } : i));
  const setSettings = (patch: Partial<SolveInput['settings']>) => P.updateInput((i) => ({ ...i, settings: { ...i.settings, ...patch } }));

  const assignedTo = (tid: string) => (P.latest ? Object.values(P.latest.assignment).filter((x) => x === tid).length : 0);

  return (
    <section className="step" aria-labelledby="h-venue">
      <StepHeader
        id="h-venue"
        title="Venue"
        sub={chairMode ? 'Set out rows of chairs facing the stage. Each chair gets a comfort estimate from heaters and the entrance draught. It is an estimate, not a temperature.' : "Arrange tables and heaters. Each table gets a comfort estimate from heaters and the entrance draught — an estimate, not a temperature."}
        actions={
          <button type="button" className="primary" onClick={next}>
            Continue to rules <Icon name="chevronRight" />
          </button>
        }
      />

      <div className="kpis" aria-label="Venue summary">
        {chairMode ? (
          <Stat icon="seating" value={zones.seats} label={`chairs in ${input.seating!.chairs!.rows} rows`} />
        ) : (
          <>
            <Stat icon="table" value={input.tables.filter((t) => t.active !== false).length} label="tables" />
            <Stat value={zones.seats} label="seats" />
          </>
        )}
        <Stat icon="flame" value={zones.warm} label="warm" />
        <Stat value={zones.normal} label="normal" />
        <Stat value={zones.draughty} label="draughty" />
        {zones.closed > 0 && <Stat value={zones.closed} label="closed" />}
        <Stat icon="wheelchair" value={zones.verified} label="verified accessible" tone={zones.verified ? 'ok' : 'warn'} />
        {zones.unverified > 0 && <Stat icon="alert" value={zones.unverified} label="accessible, not verified" tone="warn" />}
      </div>

      <CapacitySection P={P} />
      <AccessSection
        P={P}
        spaces={accessSpaces(input)}
        setSpaces={(ids, verified) => {
          const s = new Set(ids);
          if (chairMode) editLayout(P, (l) => ({ ...l, verified: verified ? [...l.verified, ...ids] : l.verified.filter((n) => !s.has(n)) }));
          else P.updateInput((i) => ({ ...i, tables: i.tables.map((t) => (s.has(t.id) ? { ...t, accessVerified: verified } : t)) }));
        }}
      />

      <div className={`venue-layout ${panel ? '' : 'panel-closed'}`}>
        <div className="map-col">
          <div className="map-toolbar">
            <div className="seg" role="radiogroup" aria-label="Seating type">
              <button type="button" role="radio" aria-checked={!chairMode} className={chairMode ? '' : 'on'} onClick={() => changeMode('table')}>Tables</button>
              <button type="button" role="radio" aria-checked={chairMode} className={chairMode ? 'on' : ''} onClick={() => changeMode('chair')}>Chairs in rows</button>
            </div>
            {chairMode && (
              <div className="seg" role="radiogroup" aria-label="When I click a chair">
                {CHAIR_TOOLS.map((t) => (
                  <button key={t.k} type="button" role="radio" aria-checked={tool === t.k} className={tool === t.k ? 'on' : ''} onClick={() => setTool(t.k)}>{t.label}</button>
                ))}
              </div>
            )}
            {!chairMode && <button
              type="button"
              className="secondary small"
              onClick={() =>
                P.updateInput((i) => {
                  const n = i.tables.length + 1;
                  let k = n;
                  while (i.tables.some((t) => t.id === `T${k}`)) k++;
                  const maxRow = Math.max(0, ...i.tables.map((t) => t.row));
                  const t: Table = { id: `T${k}`, name: `Table ${k}`, capacity: layout.cap, zone: 'normal', nearStage: false, accessible: false, accessVerified: false, wheelchairSpaces: 0, active: true, covered: true, row: maxRow + 1, col: 0, x: MARGIN_X, y: STAGE_H + 80 + (maxRow + 1) * CELL_H };
                  setSel(t.id);
                  setPanel(true);
                  return { ...i, tables: [...i.tables, t] };
                })
              }
            >
              <Icon name="plus" size={16} /> Table
            </button>}
            {venue ? (
              <button
                type="button"
                className="secondary small"
                onClick={() =>
                  setVenue((v) => {
                    let k = v.features.filter((f) => f.type === 'heater').length + 1;
                    while (v.features.some((f) => f.id === `H${k}`)) k++;
                    setFeat(`H${k}`);
                    setPanel(true);
                    return { ...v, features: [...v.features, { id: `H${k}`, type: 'heater', x: v.width / 2, y: v.height / 2, radius: 280, active: true, label: `Heater ${k}` }] };
                  })
                }
              >
                <Icon name="flame" size={16} /> Heater
              </button>
            ) : (
              <button type="button" className="secondary small" onClick={() => P.updateInput((i) => ({ ...i, venue: generateVenue(i.tables) }))}>Add heaters & entrance</button>
            )}
            <span className="grow" />
            <label className="check small">
              <input type="checkbox" checked={radius} onChange={(e) => setRadius(e.target.checked)} /> Heat & draught
            </label>
            {venue && (
              <label className="check small">
                <input type="checkbox" checked={venue.openAir} onChange={(e) => setVenue((v) => ({ ...v, openAir: e.target.checked }))} /> Open-air lawn
              </label>
            )}
            <button type="button" className="icon panel-toggle" aria-expanded={panel} aria-controls="venue-panel" onClick={() => setPanel((x) => !x)} aria-label={panel ? 'Hide side panel' : 'Show side panel'}>
              <Icon name="panel" />
            </button>
          </div>
          <FloorPlan
            tables={seats}
            venue={venue}
            mode="edit"
            selected={sel}
            onSelect={pickSeat}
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
          <ZoneLegend chairs={chairMode} />
        </div>

        <aside className="inspector" id="venue-panel" aria-label="Details" hidden={!panel}>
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
                      Checked on site: step-free route and a clear space
                    </label>
                    {!table.accessVerified && <p className="small warn-text">Wheelchair users are only seated here once this is checked.</p>}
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
          {chair && (
            <div className="card">
              <h2>{seatLabel(chair.id, seats)}</h2>
              {venue && chair.active !== false && <Comfort t={chair} v={venue} />}
              <ChairCard P={P} chair={chair} who={(() => {
                const gid = P.latest && Object.keys(P.latest.assignment).find((k) => P.latest!.assignment[k] === chair.id);
                return gid ? input.guests.find((g) => g.id === gid)?.name : undefined;
              })()} />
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
          {!table && !chair && !feature && (
            <div className="card hint-card">
              <Icon name="info" />
              <p>{chairMode ? 'Select a chair or heater on the map to edit it, or use the buttons above the map to mark many chairs. Heaters and the entrance can be dragged.' : 'Select a table or heater on the map to edit it. Drag to move, or use the arrow keys after selecting.'}</p>
            </div>
          )}

          {chairMode && <ChairLayoutForm P={P} />}
          {!chairMode && <details className="card">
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
          </details>}

          <details className="card">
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
      <StepFooter back={back} next={next} nextLabel="Continue to rules" />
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
      <p className="small muted">Estimate only.{isChairId(t.id) ? '' : ` Position ${Math.round((x / CELL_W) * 10) / 10}, ${Math.round((y / CELL_H) * 10) / 10} (table widths).`}</p>
    </div>
  );
}
