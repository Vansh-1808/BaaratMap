import data from './benchmarks.json';

/**
 * Numbers shown on the landing page. `npm run benchmark` writes benchmarks.json together with
 * docs/BENCHMARKS.md (synthetic weddings on one machine, not AWS Lambda timings). Never edit it by hand.
 */
export const BENCH = data;

export const REDUCTION = ((BENCH.emergency.fresh - BENCH.emergency.repair) / BENCH.emergency.fresh) * 100;
