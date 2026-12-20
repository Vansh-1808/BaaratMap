import { useMemo, useState } from 'react';
import { BENCH, REDUCTION } from './benchmarks';
import { Counter, useInView } from './motion';

/** Two grids of the 428 sample guests: who has to move after the same emergency. */
const COLS = 28;
function Grid({ moved, run, tone }: { moved: Set<number>; run: boolean; tone: 'fresh' | 'repair' }) {
  const n = BENCH.sampleGuests;
  const rows = Math.ceil(n / COLS);
  const orderOf = useMemo(() => new Map([...moved].map((v, k) => [v, k])), [moved]);
  return (
    <svg viewBox={`0 0 ${COLS * 12} ${rows * 12}`} className={`race-grid ${tone}${run ? ' run' : ''}`} aria-hidden="true" focusable="false">
      {Array.from({ length: n }, (_, i) => {
        const m = moved.has(i);
        const order = m ? (orderOf.get(i) ?? 0) : 0;
        return (
          <circle
            key={i}
            cx={(i % COLS) * 12 + 6}
            cy={Math.floor(i / COLS) * 12 + 6}
            r="4.2"
            className={m ? 'mv' : ''}
            style={m ? { transitionDelay: `${tone === 'fresh' ? (order / moved.size) * 1.6 : 0.6 + order * 0.25}s` } : undefined}
          />
        );
      })}
    </svg>
  );
}

function pick(count: number, seed: number) {
  // Deterministic shuffle (mulberry32 PRNG, 32-bit safe), then take the first `count` guests.
  let a = seed >>> 0;
  const rnd = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const ids = Array.from({ length: BENCH.sampleGuests }, (_, i) => i);
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [ids[i], ids[j]] = [ids[j], ids[i]];
  }
  return new Set(ids.slice(0, Math.min(count, ids.length)));
}

export function ImpactRace() {
  const [ref, inView] = useInView<HTMLDivElement>(true, '0px 0px -20% 0px');
  const [replay, setReplay] = useState(0);
  const fresh = useMemo(() => pick(BENCH.emergency.fresh, 7), []);
  const repair = useMemo(() => pick(BENCH.emergency.repair, 99), []);
  const [run, setRun] = useState(true);
  const go = inView && run;
  return (
    <div className="race" ref={ref}>
      <div key={replay}>
      <div className="race-panels">
        <figure className="race-panel">
          <figcaption>
            <span className="race-label">Fresh re-solve</span>
            <span className="race-num fresh">{go ? <Counter to={BENCH.emergency.fresh} ms={1700} /> : 0} <small>guests moved</small></span>
          </figcaption>
          <Grid moved={fresh} run={go} tone="fresh" />
        </figure>
        <figure className="race-panel winner">
          <figcaption>
            <span className="race-label">BaaratMap emergency repair</span>
            <span className="race-num repair">{go ? <Counter to={BENCH.emergency.repair} ms={900} /> : 0} <small>guests moved</small></span>
          </figcaption>
          <Grid moved={repair} run={go} tone="repair" />
        </figure>
      </div>
      <div className="race-result">
        <p className="race-big">{go ? <Counter to={REDUCTION} decimals={2} suffix="%" ms={1800} /> : '0.00%'}</p>
        <p className="race-sub">fewer guest movements, and {BENCH.emergency.retention}% of seated guests keep their seat</p>
        <button
          type="button"
          className="race-replay"
          onClick={() => {
            setRun(false);
            requestAnimationFrame(() => {
              setReplay((r) => r + 1);
              setRun(true);
            });
          }}
        >
          ↻ Replay
        </button>
      </div>
      </div>
      <p className="race-note">
        Measured synthetic benchmark: the {BENCH.sampleGuests}-guest sample wedding at tables, where the step-free route to an occupied accessible table is blocked (scenario T09 in docs/BENCHMARKS.md). Both plans come from the same input and published plan; your numbers depend on your venue and rules.
      </p>
    </div>
  );
}
