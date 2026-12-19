/** Decorative, CSS-animated wedding motifs. All aria-hidden; motion stops for reduced-motion users. */

export function FairyLights({ count = 34, sag = 38, className = '' }: { count?: number; sag?: number; className?: string }) {
  const W = 1000;
  const pts = Array.from({ length: count }, (_, i) => {
    const u = i / (count - 1);
    return { x: u * W, y: 10 + sag * 4 * u * (1 - u) };
  });
  return (
    <svg className={`fairy ${className}`} viewBox={`0 0 ${W} ${sag + 30}`} preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <path d={`M0 10 Q ${W / 2} ${10 + sag * 2} ${W} 10`} fill="none" stroke="#6b4a32" strokeWidth="1.2" opacity="0.55" vectorEffect="non-scaling-stroke" />
      {pts.map((p, i) => (
        <g key={i} className="bulb" style={{ animationDelay: `${(i * 0.37) % 3}s` }}>
          <ellipse cx={p.x} cy={p.y + 6} rx="9" ry="8" fill="#ffd98a" opacity="0.35" />
          <ellipse cx={p.x} cy={p.y + 6} rx="3" ry="3.6" fill={i % 4 === 0 ? '#ffb4c8' : '#fff1c4'} />
        </g>
      ))}
    </svg>
  );
}

export function Toran() {
  // Marigold-and-mango-leaf door garland along the top edge.
  const n = 26;
  return (
    <svg className="toran" viewBox="0 0 1000 70" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      {Array.from({ length: n }, (_, i) => {
        const x = 20 + (i * 960) / (n - 1);
        return (
          <g key={i} className="toran-drop" style={{ animationDelay: `${(i % 5) * 0.4}s`, transformOrigin: `${x}px 6px` }}>
            <line x1={x} y1="4" x2={x} y2={i % 2 ? 40 : 30} stroke="#8a6a2f" strokeWidth="0.8" />
            {Array.from({ length: i % 2 ? 4 : 3 }, (_, j) => (
              <circle key={j} cx={x} cy={12 + j * 9} r="4.4" fill={j % 2 ? '#ffc93c' : '#f28c28'} />
            ))}
            {i % 2 === 0 && <path d={`M${x} 36 q 7 8 0 20 q -7 -12 0 -20 z`} fill="#2f7d5b" opacity="0.9" />}
          </g>
        );
      })}
      <path d="M0 4 L1000 4" stroke="#c9a24c" strokeWidth="3" />
    </svg>
  );
}

export function Lantern({ className = '', hue = '#e0a72e' }: { className?: string; hue?: string }) {
  return (
    <svg className={`lantern ${className}`} viewBox="0 0 60 150" aria-hidden="true" focusable="false">
      <line x1="30" y1="0" x2="30" y2="40" stroke="#8a6a2f" strokeWidth="1.2" />
      <ellipse cx="30" cy="92" rx="34" ry="30" fill={hue} opacity="0.16" className="lantern-halo" />
      <path d="M18 40 h24 l6 10 h-36 z" fill="#7b2335" />
      <path d="M12 50 h36 c4 18 4 34 0 52 h-36 c-4 -18 -4 -34 0 -52 z" fill={hue} stroke="#7b2335" strokeWidth="2" />
      <path d="M22 50 c-3 18 -3 34 0 52 M30 50 v52 M38 50 c3 18 3 34 0 52" stroke="#7b2335" strokeWidth="1.2" fill="none" opacity="0.6" />
      <path d="M12 102 h36 l-6 10 h-24 z" fill="#7b2335" />
      <path d="M30 112 v16" stroke="#e86a92" strokeWidth="2" />
      <circle cx="30" cy="132" r="4" fill="#e86a92" />
    </svg>
  );
}

const PETALS = Array.from({ length: 14 }, (_, i) => ({
  left: 46 + ((i * 41) % 54), // keep petals on the illustration side, away from the headline
  delay: (i * 1.7) % 11,
  dur: 11 + ((i * 7) % 8),
  size: 10 + ((i * 5) % 9),
  hue: ['#f28c28', '#ffc93c', '#e86a92', '#f6b3c6', '#d9534f'][i % 5],
  drift: ((i % 3) - 1) * 60,
}));

export function Petals() {
  return (
    <div className="petals" aria-hidden="true">
      {PETALS.map((p, i) => (
        <span
          key={i}
          className="petal"
          style={{ left: `${p.left}%`, animationDelay: `${p.delay}s`, animationDuration: `${p.dur}s`, width: p.size, height: p.size * 0.72, background: p.hue, ['--drift' as string]: `${p.drift}px` }}
        />
      ))}
    </div>
  );
}

/** A scalloped Mughal arch outline used to frame the hero illustration. */
export function ArchFrame() {
  return (
    <svg className="arch-frame" viewBox="0 0 600 640" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <path d="M20 640 V230 C20 120 120 40 300 14 C480 40 580 120 580 230 V640" fill="none" stroke="#c9a24c" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
      <path d="M38 640 V236 C38 136 132 62 300 36 C468 62 562 136 562 236 V640" fill="none" stroke="#e9d7ab" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function Rangoli({ className = '' }: { className?: string }) {
  return (
    <svg className={`rangoli ${className}`} viewBox="-60 -60 120 120" aria-hidden="true" focusable="false">
      {Array.from({ length: 8 }, (_, i) => (
        <ellipse key={i} rx="12" ry="34" fill={i % 2 ? '#f28c28' : '#e86a92'} opacity="0.85" transform={`rotate(${i * 45}) translate(0 -18)`} />
      ))}
      <circle r="16" fill="#ffc93c" />
      <circle r="8" fill="#7b2335" />
    </svg>
  );
}
