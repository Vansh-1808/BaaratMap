import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { Table, Venue } from '../../shared/types';
import { comfortOf, isVerifiedAccessible, tableXY } from '../../shared/venue';
import { isChairId, type Chair } from '../../shared/chairs';
import { ChairBlock } from './ChairBlock';
import { Icon } from './Icon';

export interface TableBadge {
  used: number;
  cap: number;
  label?: string;
}

interface Props {
  tables: Table[];
  venue?: Venue;
  mode: 'edit' | 'view';
  selected?: string | null;
  onSelect?: (id: string | null) => void;
  selectedFeature?: string | null;
  onSelectFeature?: (id: string | null) => void;
  occupancy?: Map<string, TableBadge>;
  highlight?: Set<string>;
  highlightLabel?: string;
  dim?: Set<string>;
  onMoveTable?: (id: string, x: number, y: number) => void;
  onMoveFeature?: (id: string, x: number, y: number) => void;
  showRadius?: boolean;
  ariaLabel?: string;
}

const R = 46;
const ZONE_FILL = { warm: 'var(--zone-warm)', normal: 'var(--zone-normal)', draughty: 'var(--zone-cold)' } as const;
const ZONE_TEXT = { warm: 'Warm', normal: 'Normal', draughty: 'Draughty' } as const;

export function FloorPlan(p: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<{ kind: 'table' | 'feature'; id: string; x: number; y: number; moved: boolean } | null>(null);
  // small screens start zoomed in (the map scrolls inside its frame, never the page)
  // chairs are much smaller than tables, so they need more zoom to be read and tapped
  const chairs = p.tables.length > 0 && isChairId(p.tables[0].id);
  const [maxZoom, step] = chairs ? [6, 0.5] : [3, 0.2];
  const startZoom = () => (typeof window !== 'undefined' && window.innerWidth < 640 ? (chairs ? 3 : 1.8) : 1);
  const [zoom, setZoom] = useState(startZoom);
  useEffect(() => setZoom(startZoom()), [chairs]); // eslint-disable-line react-hooks/exhaustive-deps

  const bounds = useMemo(() => {
    if (p.venue) return { w: p.venue.width, h: p.venue.height };
    const pts = p.tables.map(tableXY);
    return { w: Math.max(400, ...pts.map((q) => q.x + 100)), h: Math.max(300, ...pts.map((q) => q.y + 140)) };
  }, [p.tables, p.venue]);

  const toSvg = (e: PointerEvent) => {
    const svg = svgRef.current!;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const r = pt.matrixTransform(svg.getScreenCTM()!.inverse());
    return { x: Math.round(r.x / 5) * 5, y: Math.round(r.y / 5) * 5 };
  };

  const startDrag = (kind: 'table' | 'feature', id: string) => (e: PointerEvent) => {
    if (p.mode !== 'edit') return;
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const q = toSvg(e);
    setDrag({ kind, id, x: q.x, y: q.y, moved: false });
  };
  const moveDrag = (e: PointerEvent) => {
    if (!drag) return;
    const q = toSvg(e);
    setDrag({ ...drag, x: q.x, y: q.y, moved: true });
  };
  const endDrag = () => {
    if (!drag) return;
    if (drag.moved) {
      const x = Math.max(0, Math.min(bounds.w, drag.x));
      const y = Math.max(0, Math.min(bounds.h, drag.y));
      if (drag.kind === 'table') p.onMoveTable?.(drag.id, x, y);
      else p.onMoveFeature?.(drag.id, x, y);
    }
    setDrag(null);
  };

  const onTableKey = (t: Table) => (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      p.onSelect?.(t.id);
      return;
    }
    if (p.mode === 'edit' && p.selected === t.id && p.onMoveTable && e.key.startsWith('Arrow')) {
      e.preventDefault();
      const { x, y } = tableXY(t);
      const step = e.shiftKey ? 40 : 10;
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      p.onMoveTable(t.id, x + dx, y + dy);
    }
  };

  const pos = (t: Table) => (drag?.kind === 'table' && drag.id === t.id ? { x: drag.x, y: drag.y } : tableXY(t));
  const fpos = (f: { id: string; x: number; y: number }) => (drag?.kind === 'feature' && drag.id === f.id ? { x: drag.x, y: drag.y } : f);

  return (
    <div className={`floorplan ${p.mode === 'edit' ? 'editing' : ''}`}>
      <div className="fp-zoom" role="group" aria-label="Zoom">
        <button type="button" onClick={() => setZoom((z) => Math.max(z > 1 ? 1 : 0.6, +(z - (z > 1 ? step : 0.2)).toFixed(1)))} aria-label="Zoom out"><Icon name="zoomOut" size={16} /></button>
        <span aria-live="polite" className="zoom-val">{Math.round(zoom * 100)}%</span>
        <button type="button" onClick={() => setZoom((z) => Math.min(maxZoom, +(z + step).toFixed(1)))} aria-label="Zoom in"><Icon name="zoomIn" size={16} /></button>
        <button type="button" onClick={() => setZoom(1)} aria-label="Fit map to frame">Fit</button>
      </div>
      <div className="fp-scroll">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${bounds.w} ${bounds.h}`}
          style={zoom === 1 ? { width: '100%', maxHeight: 'min(78vh, 920px)' } : { width: `${zoom * 100}%`, minWidth: `${zoom * 100}%` }}
          role="img"
          aria-label={p.ariaLabel ?? 'Venue floor plan'}
          onPointerMove={moveDrag}
          onPointerUp={endDrag}
          onPointerLeave={endDrag}
          onClick={(e) => {
            if (e.target === svgRef.current) {
              p.onSelect?.(null);
              p.onSelectFeature?.(null);
            }
          }}
        >
          <defs>
            <radialGradient id="heatGlow">
              <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="coldGlow">
              <stop offset="0%" stopColor="#60a5fa" stopOpacity="0.25" />
              <stop offset="100%" stopColor="#60a5fa" stopOpacity="0" />
            </radialGradient>
          </defs>
          <rect x={0} y={0} width={bounds.w} height={bounds.h} className="fp-floor" />
          {p.venue && (
            <>
              <rect x={p.venue.stage.x} y={p.venue.stage.y} width={p.venue.stage.w} height={p.venue.stage.h} rx={10} className="fp-stage" />
              <text x={p.venue.stage.x + p.venue.stage.w / 2} y={p.venue.stage.y + p.venue.stage.h / 2 + 6} className="fp-stage-label" textAnchor="middle">
                STAGE · MANDAP
              </text>
              {p.venue.features.map((f) => {
                const q = fpos(f);
                const sel = p.selectedFeature === f.id;
                if (f.type === 'entrance')
                  return (
                    <g key={f.id}>
                      {f.active && (p.showRadius ?? true) && <circle cx={q.x} cy={q.y} r={f.radius} fill="url(#coldGlow)" />}
                      <g
                        className={`fp-feature ${sel ? 'sel' : ''}`}
                        tabIndex={0}
                        role="button"
                        aria-label={`${f.label ?? 'Entrance'} — cold draught source`}
                        onPointerDown={startDrag('feature', f.id)}
                        onClick={(e) => {
                          e.stopPropagation();
                          p.onSelectFeature?.(f.id);
                        }}
                        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && p.onSelectFeature?.(f.id)}
                      >
                        <rect x={q.x - 70} y={q.y - 30} width={140} height={30} rx={6} className="fp-entrance" />
                        <text x={q.x} y={q.y - 10} textAnchor="middle" className="fp-entrance-label">
                          🚪 {f.label ?? 'Entrance'}
                        </text>
                      </g>
                    </g>
                  );
                return (
                  <g key={f.id}>
                    {f.active && (p.showRadius ?? true) && <circle cx={q.x} cy={q.y} r={f.radius} fill="url(#heatGlow)" />}
                    {(p.showRadius ?? true) && <circle cx={q.x} cy={q.y} r={f.radius} className={`fp-radius ${f.active ? '' : 'off'}`} />}
                    <g
                      className={`fp-feature ${sel ? 'sel' : ''}`}
                      tabIndex={0}
                      role="button"
                      aria-label={`${f.label ?? 'Heater'}, ${f.active ? 'on' : 'off'}`}
                      onPointerDown={startDrag('feature', f.id)}
                      onClick={(e) => {
                        e.stopPropagation();
                        p.onSelectFeature?.(f.id);
                      }}
                      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && p.onSelectFeature?.(f.id)}
                    >
                      <circle cx={q.x} cy={q.y} r={18} className={`fp-heater ${f.active ? 'on' : 'off'}`} />
                      <text x={q.x} y={q.y + 6} textAnchor="middle" className="fp-heater-icon">
                        {f.active ? '🔥' : '✕'}
                      </text>
                    </g>
                  </g>
                );
              })}
            </>
          )}
          {chairs && <ChairBlock chairs={p.tables as Chair[]} venue={p.venue} selected={p.selected} onSelect={p.onSelect} occupancy={p.occupancy} highlight={p.highlight} highlightLabel={p.highlightLabel} />}
          {!chairs && p.tables.map((t) => {
            const { x, y } = pos(t);
            const active = t.active !== false;
            const c = p.venue ? comfortOf(t, p.venue) : null;
            const zone = c ? c.zone : t.zone;
            const occ = p.occupancy?.get(t.id);
            const sel = p.selected === t.id;
            const hl = p.highlight?.has(t.id);
            const dim = p.dim?.has(t.id);
            const verified = isVerifiedAccessible(t);
            const label = `${t.name}. ${active ? `${ZONE_TEXT[zone]} zone${c ? `, comfort ${c.score} of 100` : ''}` : 'Closed'}. ${t.accessible ? (verified ? 'Wheelchair access verified.' : 'Accessible, not yet verified.') : ''} ${t.nearStage ? 'Near stage.' : ''} ${occ ? `${occ.used} of ${occ.cap} seats used.` : `${t.capacity} seats.`}${hl && p.highlightLabel ? ` ${p.highlightLabel}.` : ''}`;
            return (
              <g
                key={t.id}
                className={`fp-table ${sel ? 'sel' : ''} ${hl ? 'hl' : ''} ${dim ? 'dim' : ''} ${active ? '' : 'closed'} ${p.mode === 'edit' ? 'editable' : ''}`}
                transform={`translate(${x},${y})`}
                tabIndex={0}
                role="button"
                aria-label={label}
                aria-pressed={sel}
                onPointerDown={startDrag('table', t.id)}
                onClick={(e) => {
                  e.stopPropagation();
                  p.onSelect?.(t.id);
                }}
                onKeyDown={onTableKey(t)}
              >
                <title>{label}</title>
                <circle r={R} fill={active ? ZONE_FILL[zone] : 'var(--zone-closed)'} className={`fp-disc ${occ && occ.used > occ.cap ? 'over' : ''}`} />
                {hl && <circle r={R + 7} className="fp-ring" />}
                <text y={-12} textAnchor="middle" className="fp-name">
                  {t.name.replace(/^Table /, 'T')}
                </text>
                <text y={8} textAnchor="middle" className="fp-occ">
                  {active ? (occ ? `${occ.used}/${occ.cap}` : `${t.capacity} seats`) : 'closed'}
                </text>
                <text y={28} textAnchor="middle" className="fp-icons">
                  {t.accessible ? (verified ? '♿✓' : '♿?') : ''}
                  {t.nearStage ? ' ★' : ''}
                  {c?.overridden ? ' ✎' : ''}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

export function ZoneLegend({ chairs }: { chairs?: boolean }) {
  if (chairs)
    return (
      <ul className="legend" aria-label="Map legend">
        <li><span className="sw warm" /> Warm</li>
        <li><span className="sw normal" /> Normal</li>
        <li><span className="sw cold" /> Draughty</li>
        <li><span className="sw taken" /> Someone sits here</li>
        <li><b>♿</b> verified wheelchair space</li>
        <li><b>♿?</b> not yet verified</li>
        <li><b>R</b> reserved</li>
        <li><b>✕</b> unavailable</li>
        <li><span className="sw heat" /> heater reach</li>
      </ul>
    );
  return (
    <ul className="legend" aria-label="Map legend">
      <li><span className="sw warm" /> Warm</li>
      <li><span className="sw normal" /> Normal</li>
      <li><span className="sw cold" /> Draughty</li>
      <li><span className="sw closed" /> Closed</li>
      <li><b>♿✓</b> verified access</li>
      <li><b>♿?</b> not yet verified</li>
      <li><b>★</b> near stage</li>
      <li><b>✎</b> set by planner</li>
      <li><span className="sw heat" /> heater reach</li>
    </ul>
  );
}
