# Benchmarks (local, synthetic fixtures)

Environment: Darwin 27.2.0 · Apple M1 Pro ×10 · Node v26.10.0 · 2026-12-20T06:58:27.783Z

All fixtures are synthetic. These are measurements from one machine, **not** AWS Lambda timings and not guarantees.
Effort = 2 (default), time budget = 8 s. "Valid" = the independent validator accepted the plan; "complete" = every attending guest seated.

## Solve time

| Scenario | Attending | Runs (seeds) | Median ms | p95 ms | Max ms | Complete | Valid | Notes |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| T02 synthetic small event | 100 | 7 | 48 | 50 | 50 | 7/7 | 7/7 | heap ≤ 14 MB |
| T01 original sample + venue (428 attending) | 428 | 7 | 487 | 601 | 601 | 7/7 | 7/7 | heap ≤ 22 MB |
| T03 synthetic 1,000 guests | 1000 | 7 | 667 | 860 | 860 | 7/7 | 7/7 | heap ≤ 31 MB |
| T03 synthetic 2,000 guests (API limit) | 2000 | 3 | 2996 | 3379 | 3379 | 3/3 | 3/3 | heap ≤ 47 MB |

p95 with ≤7 runs is the maximum observation; treat it as indicative.

## Emergency repair vs fresh re-solve (same input, same baseline plan)

"Moved" counts previously seated, still-attending guests whose table changed or who lost their seat.

| Incident | Min-disruption moved | Max-comfort moved | Fresh re-solve moved | Retention (min-disruption) | Status | Time for both options + fresh (ms) |
|---|---:|---:|---:|---:|---|---:|
| T09 occupied accessible table loses access | 3 | 6 | 400 | 99.3% | FEASIBLE_COMPLETE | 1279 |
| T10 family cancels + late family of 5 | 0 | 2 | 395 | 100.0% | FEASIBLE_COMPLETE | 996 |
| T11 late couple (no cancellation) | 0 | 0 | 418 | 100.0% | FEASIBLE_COMPLETE | 1240 |
| T12 20 cancellations | 0 | 11 | 394 | 100.0% | FEASIBLE_COMPLETE | 722 |
| T08 heater H1 fails | 0 | 13 | 399 | 100.0% | FEASIBLE_COMPLETE | 1261 |
| T14 heater H3 fails + late family of 3 | 0 | 5 | 406 | 100.0% | FEASIBLE_COMPLETE | 997 |
| T13 family cancels + an occupied table closes | 9 | 9 | 380 | 97.8% | FEASIBLE_COMPLETE | 841 |

## Baseline (v1 solver, measured earlier on a Linux machine)

From `docs/evidence/baseline-audit.txt` (v1 solver): an occupied accessible table losing access made the v1 repair move **105** guests (fresh solve 409);
with no accessible tables v1 reported a misleading "hall is short on seats".
