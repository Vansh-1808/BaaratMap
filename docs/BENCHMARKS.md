# Benchmarks (local, synthetic fixtures)

Environment: Linux 6.18.44-fc-v2836 · Intel(R) Xeon(R) Processor @ 2.30GHz ×2 · Node v22.23.5 · 2026-12-18T11:46:19.828Z

All fixtures are synthetic. These are measurements from one machine, **not** AWS Lambda timings and not guarantees.
Effort = 2 (default), time budget = 8 s. "Valid" = the independent validator accepted the plan; "complete" = every attending guest seated.

## Solve time

| Scenario | Attending | Runs (seeds) | Median ms | p95 ms | Max ms | Complete | Valid | Notes |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| T02 synthetic small event | 100 | 7 | 86 | 102 | 102 | 7/7 | 7/7 | heap ≤ 14 MB |
| T01 original sample + venue (428 attending) | 428 | 7 | 652 | 771 | 771 | 7/7 | 7/7 | heap ≤ 22 MB |
| T03 synthetic 1,000 guests | 1000 | 7 | 869 | 1105 | 1105 | 7/7 | 7/7 | heap ≤ 32 MB |
| T03 synthetic 2,000 guests (API limit) | 2000 | 3 | 4153 | 4410 | 4410 | 3/3 | 3/3 | heap ≤ 27 MB |

p95 with ≤7 runs is the maximum observation; treat it as indicative.

## Emergency repair vs fresh re-solve (same input, same baseline plan)

"Moved" counts previously seated, still-attending guests whose table changed or who lost their seat.

| Incident | Min-disruption moved | Max-comfort moved | Fresh re-solve moved | Retention (min-disruption) | Status | Time for both options + fresh (ms) |
|---|---:|---:|---:|---:|---|---:|
| T09 occupied accessible table loses access | 3 | 241 | 400 | 99.3% | FEASIBLE_COMPLETE | 1578 |
| T10 family cancels + late family of 5 | 0 | 0 | 395 | 100.0% | FEASIBLE_COMPLETE | 1453 |
| T11 late couple (no cancellation) | 0 | 0 | 418 | 100.0% | FEASIBLE_COMPLETE | 1553 |
| T12 20 cancellations | 0 | 5 | 394 | 100.0% | FEASIBLE_COMPLETE | 1080 |
| T08 heater H1 fails | 0 | 0 | 399 | 100.0% | FEASIBLE_COMPLETE | 1650 |
| T14 heater H3 fails + late family of 3 | 0 | 1 | 406 | 100.0% | FEASIBLE_COMPLETE | 1513 |
| T13 family cancels + an occupied table closes | 9 | 11 | 380 | 97.8% | FEASIBLE_COMPLETE | 1339 |

## Baseline (before this upgrade), same machine

From `docs/evidence/baseline-audit.txt` (v1 solver): an occupied accessible table losing access made the v1 repair move **105** guests (fresh solve 409);
with no accessible tables v1 reported a misleading "hall is short on seats".
