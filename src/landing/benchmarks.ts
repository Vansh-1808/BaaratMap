/**
 * Numbers shown on the landing page. Every value comes from docs/BENCHMARKS.md
 * (synthetic fixtures, measured locally, not AWS Lambda timings). Update both together.
 */
export const BENCH = {
  sampleGuests: 428, // T01: 428 attending, 7/7 runs complete & valid
  sampleRuns: 7,
  solveMedianMs: 364, // T01 median solve time, browser/Node on one machine
  largestGuests: 2000, // T03: 2,000 guests, 3/3 runs complete & valid
  emergency: {
    // T09: an occupied accessible table loses its step-free route
    fresh: 400, // previously seated guests moved by a fresh re-solve
    repair: 3, // moved by the minimum-disruption repair
    retention: 99.3, // % of seated guests who kept their table
  },
} as const;

export const REDUCTION = ((BENCH.emergency.fresh - BENCH.emergency.repair) / BENCH.emergency.fresh) * 100; // 99.25
