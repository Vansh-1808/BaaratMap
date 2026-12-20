# Benchmarks (local, synthetic fixtures)

Environment: Darwin 27.2.0 · Apple M1 Pro ×10 · Node v26.10.0 · 2026-12-20T13:58:29.861Z

All fixtures are synthetic. These are measurements from one machine, **not** AWS Lambda timings and not guarantees.
Effort = 2 (default), time budget = 8 s. "Complete" = every attending guest is seated and the independent validator accepted the plan.

## Table Mode and Chair Mode

Same guest lists in both modes. Each plan is checked by the independent validator; "hard violations" is the total over all runs.
Families count as together in Table Mode when they share one table, and in Chair Mode when they sit in touching chairs (side by side or directly behind). These are different tests, so do not compare the two percentages directly.

| Mode | Scenario | Attending | Seats | Runs | Median ms | Max ms | Seated | Complete | Hard violations | Wheelchair users in verified spaces | Families together |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Table | T01 sample wedding | 428 | 440 | 7 | 364 | 576 | 100.0% | 7/7 | 0 | 35/35 | 479/525 (91%) |
| Chair | T01 sample wedding | 428 | 480 | 7 | 1277 | 1308 | 100.0% | 7/7 | 0 | 35/35 | 514/525 (98%) |
| Table | 100 synthetic guests | 100 | 110 | 5 | 39 | 44 | 100.0% | 5/5 | 0 | 4/4 | 103/103 (100%) |
| Chair | 100 synthetic guests | 100 | 112 | 5 | 163 | 168 | 100.0% | 5/5 | 0 | 4/4 | 103/103 (100%) |
| Table | 500 synthetic guests | 500 | 540 | 5 | 264 | 279 | 100.0% | 5/5 | 0 | 32/32 | 482/486 (99%) |
| Chair | 500 synthetic guests | 500 | 552 | 5 | 1163 | 1195 | 100.0% | 5/5 | 0 | 32/32 | 486/486 (100%) |
| Table | 1,000 synthetic guests | 1000 | 1070 | 5 | 735 | 808 | 100.0% | 5/5 | 0 | 58/58 | 951/960 (99%) |
| Chair | 1,000 synthetic guests | 1000 | 1116 | 5 | 2274 | 2347 | 100.0% | 5/5 | 0 | 58/58 | 960/960 (100%) |
| Table | 1,200 synthetic guests | 1200 | 1280 | 5 | 1022 | 1269 | 100.0% | 5/5 | 0 | 74/74 | 1151/1160 (99%) |
| Chair | 1,200 synthetic guests | 1200 | 1332 | 5 | 2654 | 2794 | 100.0% | 5/5 | 0 | 74/74 | 1160/1160 (100%) |
| Table | 2,000 synthetic guests | 2000 | 2130 | 3 | 2966 | 3208 | 100.0% | 3/3 | 0 | 66/66 | 1162/1172 (99%) |
| Chair | 2,000 synthetic guests | 2000 | 2208 | 3 | 4556 | 4636 | 100.0% | 3/3 | 0 | 66/66 | 1172/1172 (100%) |
| Table | Expected to be incomplete: no space verified | 428 | 440 | 1 | 341 | 341 | 98.8% | 0/1 | 0 | 0/5 | 67/75 (89%) |
| Chair | Expected to be incomplete: no space verified | 428 | 480 | 1 | 1269 | 1269 | 98.8% | 0/1 | 0 | 0/5 | 70/75 (93%) |
| Table | Expected to be incomplete: 4 tables too few | 428 | 400 | 1 | 931 | 931 | 92.3% | 0/1 | 0 | 5/5 | 58/75 (77%) |
| Chair | Expected to be incomplete: 40 chairs too few | 428 | 384 | 1 | 1298 | 1298 | 88.6% | 0/1 | 0 | 5/5 | 36/75 (48%) |

Runs that hit the 8 s limit: 0. The "expected to be incomplete" rows show that the solver leaves guests unseated, and says why, when no safe seat exists.

## Memory and record size

DynamoDB allows 400 KB per item; the app refuses to save above 380 KB.

| Mode | Scenario | Heap MB | Event record KB | Plan version record KB |
|---|---|---:|---:|---:|
| Table | T01 sample wedding | 19 | 59 | 73 |
| Chair | T01 sample wedding | 34 | 51 | 63 |
| Table | 100 synthetic guests | 30 | 12 | 14 |
| Chair | 100 synthetic guests | 36 | 10 | 12 |
| Table | 500 synthetic guests | 37 | 57 | 65 |
| Chair | 500 synthetic guests | 40 | 48 | 56 |
| Table | 1,000 synthetic guests | 31 | 115 | 129 |
| Chair | 1,000 synthetic guests | 46 | 95 | 111 |
| Table | 1,200 synthetic guests | 58 | 138 | 155 |
| Chair | 1,200 synthetic guests | 47 | 114 | 133 |
| Table | 2,000 synthetic guests | 47 | 233 | 262 |
| Chair | 2,000 synthetic guests | 64 | 191 | 223 |

## Browser and AWS Lambda

The times above are Node on one laptop, running the same code as the browser. See `docs/evidence/browser-benchmark.json` for times inside Chrome.
**AWS Lambda: not measured.** It needs a signed-in account on the deployed app. The seating screen shows the Lambda compute time after each signed-in solve.

## In Chrome (one run each, includes test-tool overhead)

Measured with `npm run benchmark:browser` in Chrome 159.0.8154.108. These use a simpler imported guest list than the table above, so the solver times differ.

| Mode | Guests | Import CSV ms | Find guest in list ms | Solver ms | Generate to result ms | Draw map ms | Find guest on map ms | Seated |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Table | 100 | 47 | 16 | 43 | 125 | 35 | 9 | 100/100 |
| Chair | 100 | 35 | 12 | 53 | 118 | 32 | 5 | 100/100 |
| Table | 500 | 266 | 23 | 157 | 222 | 35 | 8 | 500/500 |
| Chair | 500 | 274 | 10 | 265 | 826 | 59 | 10 | 500/500 |
| Table | 1000 | 273 | 9 | 374 | 834 | 61 | 8 | 1000/1000 |
| Chair | 1000 | 271 | 8 | 480 | 830 | 80 | 14 | 1000/1000 |
| Table | 1200 | 273 | 10 | 553 | 849 | 46 | 9 | 1200/1200 |
| Chair | 1200 | 259 | 13 | 595 | 834 | 83 | 13 | 1200/1200 |
| Table | 2000 | 273 | 9 | 1856 | 2351 | 73 | 10 | 2000/2000 |
| Chair | 2000 | 269 | 9 | 1100 | 1354 | 107 | 27 | 2000/2000 |

## Emergency repair vs fresh re-solve (same input, same baseline plan)

"Moved" counts previously seated, still-attending guests whose table or chair changed or who lost their seat.

| Mode | Incident | Min-disruption moved | Max-comfort moved | Fresh re-solve moved | Retention (min-disruption) | Status | Time for both options + fresh (ms) |
|---|---|---:|---:|---:|---:|---|---:|
| Table | T09 occupied accessible table loses access | 3 | 6 | 400 | 99.3% | FEASIBLE_COMPLETE | 1246 |
| Table | T10 family cancels + late family of 5 | 0 | 2 | 395 | 100.0% | FEASIBLE_COMPLETE | 969 |
| Table | T11 late couple (no cancellation) | 0 | 0 | 418 | 100.0% | FEASIBLE_COMPLETE | 1223 |
| Table | T12 20 cancellations | 0 | 11 | 394 | 100.0% | FEASIBLE_COMPLETE | 711 |
| Table | T08 heater H1 fails | 0 | 13 | 399 | 100.0% | FEASIBLE_COMPLETE | 1272 |
| Table | T14 heater H3 fails + late family of 3 | 0 | 5 | 406 | 100.0% | FEASIBLE_COMPLETE | 1002 |
| Table | T13 family cancels + an occupied table closes | 9 | 9 | 380 | 97.8% | FEASIBLE_COMPLETE | 829 |
| Chair | Left walkway blocked (1 wheelchair users on it) | 2 | 10 | 418 | 99.5% | FEASIBLE_COMPLETE | 3167 |
| Chair | Centre aisle blocked | 5 | 11 | 422 | 98.8% | FEASIBLE_INCOMPLETE | 3249 |
| Chair | Late couple | 0 | 0 | 413 | 100.0% | FEASIBLE_COMPLETE | 3158 |
| Chair | Family cancels + late family of 5 | 0 | 0 | 414 | 100.0% | FEASIBLE_COMPLETE | 3137 |
| Chair | Heater H1 fails | 0 | 12 | 418 | 100.0% | FEASIBLE_COMPLETE | 3123 |
| Chair | Row E (24 chairs) closed | 24 | 47 | 415 | 94.4% | FEASIBLE_COMPLETE | 3299 |

## Baseline (v1 solver, measured earlier on a Linux machine)

From `docs/evidence/baseline-audit.txt` (v1 solver): an occupied accessible table losing access made the v1 repair move **105** guests (fresh solve 409);
with no accessible tables v1 reported a misleading "hall is short on seats".
