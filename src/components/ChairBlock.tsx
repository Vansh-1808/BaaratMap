import { memo, useMemo, type KeyboardEvent, type MouseEvent } from 'react';
import type { Venue } from '../../shared/types';
import type { Chair } from '../../shared/chairs';
import { rowLabel } from '../../shared/chairs';
import { comfortOf, isVerifiedAccessible } from '../../shared/venue';
import type { TableBadge } from './FloorPlan';

const ZONE_FILL = { warm: 'var(--zone-warm)', normal: 'var(--zone-normal)', draughty: 'var(--zone-cold)' } as const;

interface Props {
  chairs: Chair[];
  venue?: Venue;
  selected?: string | null;
  onSelect?: (id: string) => void;
  occupancy?: Map<string, TableBadge>;
  highlight?: Set<string>;
  highlightLabel?: string;
}

/**
 * Draws the chairs on the floor plan. One click handler serves the whole block and the Tab key stops
 * once (arrow keys move between chairs), so 2,000 chairs stay quick to draw and to move through.
 */
export const ChairBlock = memo(function ChairBlock({ chairs, venue, selected, onSelect, occupancy, highlight, highlightLabel }: Props) {
  const per = useMemo(() => chairs.reduce((m, c) => Math.max(m, c.col + 1), 1), [chairs]);
  const zones = useMemo(() => chairs.map((c) => (venue ? comfortOf(c, venue).zone : c.zone)), [chairs, venue]);
  const tabStop = selected && chairs.some((c) => c.id === selected) ? selected : chairs[0]?.id;
  const idOf = (e: MouseEvent | KeyboardEvent) => (e.target as Element).closest('[data-chair]')?.getAttribute('data-chair') ?? null;
  const onKey = (e: KeyboardEvent<SVGGElement>) => {
    const id = idOf(e);
    if (!id) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelect?.(id);
      return;
    }
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -per, ArrowDown: per }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = chairs[chairs.findIndex((c) => c.id === id) + step];
    if (next) (e.currentTarget.querySelector(`[data-chair="${next.id}"]`) as SVGElement | null)?.focus();
  };
  return (
    <g
      onClick={(e) => {
        const id = idOf(e);
        if (!id) return;
        e.stopPropagation();
        onSelect?.(id);
      }}
      onKeyDown={onKey}
    >
      {chairs.map((c, i) => {
        const open = c.active !== false;
        const occ = occupancy?.get(c.id);
        const taken = !!occ && occ.used > 0;
        const ok = isVerifiedAccessible(c);
        const hl = highlight?.has(c.id);
        const state = !open ? 'Unavailable' : taken ? (occ.label ?? 'Taken') : c.reserved ? 'Reserved' : 'Free';
        const label = `Row ${rowLabel(c.row)}, Chair ${c.col + 1}. ${state}. ${open ? `${zones[i]} zone.` : ''}${c.accessible ? (ok ? ' Wheelchair space, verified.' : ' Wheelchair space, not yet verified.') : ''}${hl && highlightLabel ? ` ${highlightLabel}.` : ''}`;
        return (
          <g
            key={c.id}
            data-chair={c.id}
            className={`fp-chair ${taken ? 'taken' : ''} ${open ? '' : 'closed'} ${c.reserved ? 'held' : ''} ${selected === c.id ? 'sel' : ''} ${hl ? 'hl' : ''}`}
            transform={`translate(${c.x},${c.y})`}
            tabIndex={c.id === tabStop ? 0 : -1}
            role="button"
            aria-label={label}
            aria-pressed={selected === c.id}
          >
            <title>{label}</title>
            <rect x={-12} y={-13} width={24} height={26} rx={6} fill={open ? ZONE_FILL[zones[i]] : 'var(--zone-closed)'} />
            <text y={4} textAnchor="middle" className={c.accessible ? 'fp-chair-wc' : ''}>
              {!open ? '✕' : c.accessible ? (ok ? '♿' : '♿?') : c.reserved && !taken ? 'R' : c.col + 1}
            </text>
          </g>
        );
      })}
      {chairs.filter((c) => c.col === 0).map((c) => (
        <text key={c.row} x={c.x! - 30} y={c.y! + 6} textAnchor="middle" className="fp-row-label" aria-hidden>
          {rowLabel(c.row)}
        </text>
      ))}
    </g>
  );
});
