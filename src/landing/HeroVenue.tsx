import { useEffect, useMemo, useState } from 'react';
import { prefersReducedMotion, useInView } from './motion';

/**
 * Animated illustration of what the planner does: guests walk to seats grouped by family,
 * elders take the heater-warmed tables, then a late RSVP arrives and the plan is repaired
 * by moving a single guest. Decorative (aria-hidden); a text summary is provided.
 */
type Fam = { color: string; name: string };
const FAM: Fam[] = [
  { color: '#e86a92', name: 'rose' },
  { color: '#ef9a2c', name: 'marigold' },
  { color: '#2f7d5b', name: 'emerald' },
  { color: '#7b2335', name: 'burgundy' },
  { color: '#c9a24c', name: 'champagne' },
  { color: '#9b5d9b', name: 'plum' },
];
const TABLES = [
  { x: 118, y: 212, zone: 'warm' },
  { x: 280, y: 212, zone: 'warm' },
  { x: 442, y: 212, zone: 'warm' },
  { x: 118, y: 352, zone: 'normal', access: true },
  { x: 280, y: 352, zone: 'cold' },
  { x: 442, y: 352, zone: 'normal' },
] as const;
const HEATERS = [
  { x: 199, y: 262 },
  { x: 361, y: 262 },
];
const ENTRANCE = { x: 280, y: 488 };
const SEAT_R = 41;
const seatXY = (t: number, s: number) => {
  const a = (-90 + s * 60) * (Math.PI / 180);
  return { x: TABLES[t].x + Math.cos(a) * SEAT_R, y: TABLES[t].y + Math.sin(a) * SEAT_R };
};

type G = { id: number; fam: number; elder?: boolean; wheel?: boolean; t: number; s: number };
// Table plan: families stay together, elders at warm tables, wheelchair user at the accessible table.
const PLAN: Array<[number, number, Array<'e' | 'w' | ''>]> = [
  [0, 0, ['e', 'e', '', '', '', '']],
  [1, 1, ['e', '', '', '', '', '']],
  [2, 2, ['e', 'e', '', '', '', '']],
  [3, 3, ['w', '', '', '', '']],
  [4, 4, ['', '', '', '']],
  [5, 5, ['', '', 'e', '', '']],
];
const GUESTS: G[] = [];
for (const [t, fam, seats] of PLAN) seats.forEach((k, s) => GUESTS.push({ id: GUESTS.length, fam, t, s, elder: k === 'e', wheel: k === 'w' }));
const MOVER = GUESTS.find((g) => g.t === 1 && g.s === 3)!; // a cousin at the warm table…
const MOVER_TO = { t: 4, s: 4 }; // …moves to a free seat at a cooler table
const NEW = { id: 999, fam: 1, elder: true, t: 1, s: 3 }; // Nani-ji takes the warm seat next to her family

const jitter = (i: number) => ({ x: ENTRANCE.x + ((i * 37) % 70) - 35, y: ENTRANCE.y + ((i * 53) % 24) - 6 });

const STEPS = [
  { at: 0, text: 'Guests arriving…' },
  { at: 80, text: 'Guests arriving…' },
  { at: 3500, text: 'Families together · elders by the heaters' },
  { at: 5600, text: 'New RSVP! Nani-ji needs a warm seat' },
  { at: 6900, text: 'Replanning: one cousin shifts tables' },
  { at: 7900, text: 'Replanning: one cousin shifts tables' },
  { at: 9000, text: 'Done: 1 guest moved, everyone else stays put' },
  { at: 12400, text: 'Done: 1 guest moved, everyone else stays put' },
];
const LOOP = 13200;

export function HeroVenue() {
  const [ref, inView] = useInView<HTMLDivElement>(false, '0px');
  const reduced = useMemo(prefersReducedMotion, []);
  const [phase, setPhase] = useState(reduced ? 6 : 0);
  const [cycle, setCycle] = useState(0);

  useEffect(() => {
    if (reduced || !inView) return;
    const timers = STEPS.map((s, i) => window.setTimeout(() => setPhase(i), s.at));
    timers.push(window.setTimeout(() => setCycle((c) => c + 1), LOOP));
    return () => timers.forEach(clearTimeout);
  }, [reduced, inView, cycle]);

  const posOf = (g: G) => {
    if (phase === 0 || phase === 7) return jitter(g.id);
    if (g.id === MOVER.id && phase >= 4) return seatXY(MOVER_TO.t, MOVER_TO.s);
    return seatXY(g.t, g.s);
  };
  const newPos = phase >= 5 && phase < 7 ? seatXY(NEW.t, NEW.s) : { x: ENTRANCE.x, y: ENTRANCE.y - 4 };
  const moverFrom = seatXY(MOVER.t, MOVER.s);
  const moverTo = seatXY(MOVER_TO.t, MOVER_TO.s);

  return (
    <div className="hero-venue" ref={ref}>
      <svg viewBox="0 0 560 520" className="hv" data-phase={phase} aria-hidden="true" focusable="false">
        <defs>
          <radialGradient id="hv-heat">
            <stop offset="0" stopColor="#ffb347" stopOpacity="0.75" />
            <stop offset="0.55" stopColor="#ffcf7a" stopOpacity="0.28" />
            <stop offset="1" stopColor="#ffe3ad" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="hv-cold" cx="0.5" cy="1" r="0.9">
            <stop offset="0" stopColor="#9cc3e6" stopOpacity="0.45" />
            <stop offset="1" stopColor="#cfe2f3" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="hv-dome" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#9b2c43" />
            <stop offset="1" stopColor="#6a1c2c" />
          </linearGradient>
          <clipPath id="hv-lawn">
            <rect x="8" y="118" width="544" height="394" rx="26" />
          </clipPath>
          <pattern id="hv-tiles" width="28" height="28" patternUnits="userSpaceOnUse">
            <path d="M14 2 L26 14 L14 26 L2 14 Z" fill="none" stroke="#ead9b8" strokeWidth="0.8" />
          </pattern>
        </defs>

        {/* lawn */}
        <rect x="8" y="118" width="544" height="394" rx="26" fill="#fdf6ea" />
        <rect x="8" y="118" width="544" height="394" rx="26" fill="url(#hv-tiles)" opacity="0.7" />
        <ellipse cx="280" cy="512" rx="230" ry="120" fill="url(#hv-cold)" clipPath="url(#hv-lawn)" />
        <path className="hv-draught" d="M240 500 q 8 -18 0 -36 M280 504 q 8 -20 0 -40 M320 500 q 8 -18 0 -36" fill="none" stroke="#7fa9d3" strokeWidth="2" strokeLinecap="round" opacity="0.7" />
        {/* step-free aisle to the accessible table */}
        <path d="M262 488 C 210 470, 150 430, 126 396" fill="none" stroke="#2f7d5b" strokeWidth="2.5" strokeDasharray="5 7" className="hv-aisle" opacity="0.65" />

        {/* heaters */}
        {HEATERS.map((h, i) => (
          <g key={i}>
            <circle className="hv-glow" cx={h.x} cy={h.y} r="92" fill="url(#hv-heat)" style={{ animationDelay: `${i * 1.3}s` }} />
            <rect x={h.x - 7} y={h.y - 4} width="14" height="20" rx="3" fill="#5e4a3a" />
            <path className="hv-flame" d={`M${h.x} ${h.y - 16} c 6 7 5 11 0 13 c -5 -2 -6 -6 0 -13 z`} fill="#ff8a1f" style={{ animationDelay: `${i * 0.4}s` }} />
          </g>
        ))}

        {/* tables */}
        {TABLES.map((t, i) => {
          const flash = phase >= 6 && phase < 7 && (i === MOVER.t || i === MOVER_TO.t);
          return (
            <g key={i}>
              {flash && <circle cx={t.x} cy={t.y} r="58" className="hv-flash" fill="none" stroke="#e0a72e" strokeWidth="3" />}
              <circle cx={t.x} cy={t.y} r="27" fill={t.zone === 'warm' ? '#f8d8ae' : t.zone === 'cold' ? '#dbe8f5' : '#efe6d8'} stroke="#d9c49a" strokeWidth="1.5" />
              {Array.from({ length: 6 }, (_, s) => {
                const p = seatXY(i, s);
                return <circle key={s} cx={p.x} cy={p.y} r="9.5" fill="#fffaf1" stroke="#e7d7b8" strokeWidth="1" />;
              })}
              {'access' in t && t.access && (
                <g transform={`translate(${t.x - 9} ${t.y - 9})`}>
                  <rect width="18" height="18" rx="4" fill="#2f7d5b" />
                  <path d="M8 4.2a1.4 1.4 0 1 1 0 .01M7.2 7v4h4l1.6 3.2M6 8.6a3.6 3.6 0 1 0 4.8 4.6" fill="none" stroke="#fff" strokeWidth="1.4" strokeLinecap="round" />
                </g>
              )}
            </g>
          );
        })}

        {/* mover trail */}
        {phase >= 4 && phase < 7 && (
          <path d={`M${moverFrom.x} ${moverFrom.y} Q ${(moverFrom.x + moverTo.x) / 2 + 40} ${(moverFrom.y + moverTo.y) / 2} ${moverTo.x} ${moverTo.y}`} className="hv-trail" fill="none" stroke="#e0a72e" strokeWidth="2.2" strokeDasharray="4 6" />
        )}

        {/* guests */}
        {GUESTS.map((g, i) => {
          const p = posOf(g);
          return (
            <g key={g.id} className={`hv-guest${g.id === MOVER.id && phase >= 4 && phase < 7 ? ' mover' : ''}`} style={{ transform: `translate(${p.x}px, ${p.y}px)`, transitionDelay: phase === 1 ? `${i * 70}ms` : '0ms', opacity: phase === 0 || phase === 7 ? 0 : 1 }}>
              {g.elder && <circle r="10.5" fill="none" stroke="#c9a24c" strokeWidth="2" className="hv-elder" />}
              {g.wheel && <circle r="10.5" fill="none" stroke="#2f7d5b" strokeWidth="2" />}
              <circle r="7" fill={FAM[g.fam].color} />
              <circle r="2.4" cy="-1.5" cx="-1.5" fill="#fff" opacity="0.35" />
            </g>
          );
        })}
        {/* the late RSVP */}
        <g className={`hv-guest hv-new${phase >= 3 && phase < 7 ? ' show' : ''}`} style={{ transform: `translate(${newPos.x}px, ${newPos.y}px)` }}>
          <circle r="15" className="hv-ping" fill="none" stroke="#e86a92" strokeWidth="2" />
          <circle r="10.5" fill="none" stroke="#c9a24c" strokeWidth="2" />
          <circle r="7" fill={FAM[NEW.fam].color} />
        </g>
        {phase >= 3 && phase < 5 && (
          <g transform={`translate(${ENTRANCE.x + 22} ${ENTRANCE.y - 40})`}>
            <g className="hv-bubble">
              <rect width="98" height="24" rx="12" fill="#7b2335" />
              <text x="49" y="16" textAnchor="middle" fontSize="11.5" fontWeight="700" fill="#fff">New RSVP!</text>
            </g>
          </g>
        )}

        {/* mandap */}
        <g className="hv-mandap">
          <rect x="180" y="96" width="200" height="18" rx="6" fill="#7b2335" stroke="#c9a24c" strokeWidth="2" />
          {[194, 232, 320, 358].map((x, i) => (
            <rect key={x} x={x} y="40" width={i === 0 || i === 3 ? 9 : 7} height="58" rx="3" fill={i === 0 || i === 3 ? '#b4475b' : '#a03a4f'} stroke="#e6c47b" strokeWidth="1" />
          ))}
          <path d="M184 44 Q 196 6 280 2 Q 364 6 376 44 Z" fill="url(#hv-dome)" stroke="#e6c47b" strokeWidth="2" />
          <circle cx="280" cy="-2" r="5" fill="#e6c47b" />
          <g className="hv-garland">
            {Array.from({ length: 15 }, (_, k) => {
              const u = k / 14;
              return <circle key={k} cx={188 + u * 184} cy={46 + Math.sin(u * Math.PI) * 14} r="4.2" fill={k % 3 ? '#f29a24' : '#ffc93c'} />;
            })}
          </g>
          {[198, 362].map((x, k) => (
            <g key={x} className="hv-drop" style={{ animationDelay: `${k * 0.8}s`, transformOrigin: `${x}px 46px` }}>
              {Array.from({ length: 5 }, (_, j) => (
                <circle key={j} cx={x} cy={52 + j * 8} r="3.6" fill={j % 2 ? '#ffc93c' : '#f29a24'} />
              ))}
            </g>
          ))}
          <circle cx="266" cy="88" r="7" fill="#e86a92" />
          <circle cx="294" cy="88" r="7" fill="#ef9a2c" />
        </g>
        <text x="280" y="508" textAnchor="middle" fontSize="11" fill="#7e6b5a" letterSpacing="2">ENTRANCE</text>
      </svg>
      <p className="hv-status" aria-hidden="true">
        <span className="hv-dot" /> {STEPS[phase]?.text}
      </p>
      <p className="sr-only">
        Illustration: guests walk to tables grouped by family, elders sit by the heaters, a wheelchair user sits at the accessible table, and when a late guest arrives the plan changes by moving just one guest.
      </p>
    </div>
  );
}
