/** Small, distinct illustrations for the four capability panels. Decorative (aria-hidden). */

export function WarmArt() {
  return (
    <svg viewBox="0 0 240 160" className="fa fa-warm" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id="fa-heat">
          <stop offset="0" stopColor="#ffae42" stopOpacity="0.7" />
          <stop offset="1" stopColor="#ffd28a" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="84" cy="88" r="70" fill="url(#fa-heat)" className="fa-glow" />
      {[0, 1, 2].map((i) => (
        <circle key={i} cx="84" cy="88" r="20" fill="none" stroke="#f28c28" strokeWidth="1.5" className="fa-ripple" style={{ animationDelay: `${i * 1}s` }} />
      ))}
      <rect x="76" y="80" width="16" height="26" rx="4" fill="#5e4a3a" />
      <path d="M84 60 c9 10 8 17 0 20 c-8 -3 -9 -10 0 -20 z" fill="#ff8a1f" className="fa-flame" />
      <circle cx="168" cy="92" r="30" className="fa-table" stroke="#d9c49a" strokeWidth="1.5" />
      {[-90, -30, 30, 90, 150, 210].map((a, i) => {
        const r = (a * Math.PI) / 180;
        return <circle key={i} cx={168 + Math.cos(r) * 44} cy={92 + Math.sin(r) * 44} r="9" fill={i === 3 ? '#e86a92' : '#fffaf1'} stroke="#e7d7b8" />;
      })}
      <g transform="translate(124 92)">
        <circle r="13" fill="none" stroke="#c9a24c" strokeWidth="2.5" />
        <circle r="9" fill="#e86a92" />
        <path d="M-9 4 q9 9 18 0" stroke="#7b2335" strokeWidth="3" fill="none" />
      </g>
      <g transform="translate(150 18)">
        <rect width="78" height="24" rx="12" fill="#fff" stroke="#f2c38a" />
        <text x="39" y="16" textAnchor="middle" fontSize="11" fontWeight="700" fill="#a35a12">80/100 warm</text>
      </g>
    </svg>
  );
}

export function AccessArt() {
  const route = 'M24 140 C 60 140, 70 96, 112 92 S 170 70, 186 58';
  return (
    <svg viewBox="0 0 240 160" className="fa fa-access" aria-hidden="true" focusable="false">
      <rect x="8" y="128" width="40" height="24" rx="6" fill="#e3eef8" />
      <text x="28" y="144" textAnchor="middle" fontSize="9" fill="#466b8f" fontWeight="700">GATE</text>
      <path d={route} fill="none" stroke="#bfe0cf" strokeWidth="14" strokeLinecap="round" />
      <path d={route} fill="none" stroke="#2f7d5b" strokeWidth="2.5" strokeDasharray="6 8" className="fa-route" />
      <circle r="8" fill="#2f7d5b" className="fa-traveller" style={{ offsetPath: `path('${route}')` }} />
      <circle cx="196" cy="54" r="30" fill="#efe6d8" stroke="#d9c49a" strokeWidth="1.5" />
      <g transform="translate(184 42)">
        <rect width="24" height="24" rx="6" fill="#2f7d5b" />
        <path d="M11 5.5a1.8 1.8 0 1 1 0 .01M10 9.5v5h5l2 4M8.2 11.6a4.6 4.6 0 1 0 6.2 6" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
      </g>
      <g transform="translate(150 100)" className="fa-badge">
        <rect width="84" height="24" rx="12" fill="#fff" stroke="#9fd0b6" />
        <text x="42" y="16" textAnchor="middle" fontSize="11" fontWeight="700" fill="#1f6b45">✓ step-free</text>
      </g>
    </svg>
  );
}

export function DramaArt() {
  return (
    <svg viewBox="0 0 240 160" className="fa fa-drama" aria-hidden="true" focusable="false">
      <circle cx="58" cy="92" r="30" fill="#f7ecee" stroke="#e5c2ca" strokeWidth="1.5" />
      <circle cx="182" cy="92" r="30" fill="#fdf1de" stroke="#f0d3a3" strokeWidth="1.5" />
      <g className="fa-uncle a">
        <circle r="11" fill="#7b2335" />
        <path d="M-6 -4 h4 M2 -4 h4" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
        <path d="M-5 4 q5 -3 10 0" stroke="#fff" strokeWidth="1.6" fill="none" />
      </g>
      <g className="fa-uncle b">
        <circle r="11" fill="#ef9a2c" />
        <path d="M-6 -4 h4 M2 -4 h4" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
        <path d="M-5 4 q5 -3 10 0" stroke="#fff" strokeWidth="1.6" fill="none" />
      </g>
      <path className="fa-spark" d="M120 60 l-8 14 h10 l-8 16" fill="none" stroke="#e0a72e" strokeWidth="3" strokeLinejoin="round" />
      <g className="fa-ok" transform="translate(72 18)">
        <rect width="96" height="24" rx="12" fill="#fff" stroke="#e5c2ca" />
        <text x="48" y="16" textAnchor="middle" fontSize="11" fontWeight="700" fill="#7b2335">Keep apart ✓</text>
      </g>
    </svg>
  );
}

export function LastMinuteArt() {
  const chips = ['Heater failed', 'Late guests', 'Aisle blocked', 'Family cancelled'];
  return (
    <svg viewBox="0 0 240 160" className="fa fa-last" aria-hidden="true" focusable="false">
      {chips.map((c, i) => (
        <g key={c} className="fa-chip" style={{ animationDelay: `${i * 2}s` }}>
          <rect x="54" y="14" width="132" height="28" rx="14" fill="#7b2335" />
          <text x="120" y="32" textAnchor="middle" fontSize="12" fontWeight="700" fill="#fff">⚡ {c}</text>
        </g>
      ))}
      {Array.from({ length: 4 }, (_, r) =>
        Array.from({ length: 9 }, (_, c) => {
          const moved = r === 2 && c === 5;
          return <circle key={`${r}-${c}`} cx={40 + c * 20} cy={66 + r * 21} r="6.5" fill={moved ? '#e0a72e' : '#e7dccb'} className={moved ? 'fa-moved' : ''} />;
        }),
      )}
    </svg>
  );
}

export function TablesArt() {
  return (
    <svg viewBox="0 0 240 160" className="fa fa-tables" aria-hidden="true" focusable="false">
      {[[62, 56], [176, 56], [119, 112]].map(([x, y], k) => (
        <g key={k} transform={`translate(${x} ${y})`}>
          <circle r="22" fill="#fffaf1" stroke="#d9c49a" strokeWidth="1.5" />
          {Array.from({ length: 8 }, (_, i) => {
            const a = (i * Math.PI) / 4;
            return <circle key={i} cx={Math.cos(a) * 34} cy={Math.sin(a) * 34} r="7" fill={['#7b2335', '#ef9a2c', '#2f7d5b'][k]} />;
          })}
        </g>
      ))}
    </svg>
  );
}

export function ChairsArt() {
  return (
    <svg viewBox="0 0 240 160" className="fa fa-chairs" aria-hidden="true" focusable="false">
      <rect x="76" y="8" width="88" height="24" rx="6" fill="#f2deb0" stroke="#c9a24c" />
      <text x="120" y="24" textAnchor="middle" fontSize="10" fontWeight="700" fill="#7b2335">MANDAP</text>
      {['A', 'B', 'C', 'D'].map((row, r) => (
        <g key={row}>
          <text x="14" y={60 + r * 28} textAnchor="middle" fontSize="11" fontWeight="700" fill="#5e4a3a">{row}</text>
          {Array.from({ length: 8 }, (_, c) => {
            const mine = r === 1 && c > 4;
            return <rect key={c} x={28 + c * 22 + (c > 3 ? 22 : 0)} y={46 + r * 28} width="17" height="19" rx="5" fill={mine ? '#7b2335' : '#fffaf1'} stroke={mine ? '#c9a24c' : '#d9c49a'} strokeWidth="1.5" />;
          })}
        </g>
      ))}
    </svg>
  );
}
