# Benchmarks (local, synthetic fixtures)

Environment: Darwin 27.2.0 · Apple M1 Pro ×10 · Node v26.10.0 · 2026-12-20T14:41:26.781Z

All fixtures are synthetic. These are measurements from one machine, **not** AWS Lambda timings and not guarantees.
Effort = 2 (default), time budget = 8 s. "Complete" = every attending guest is seated and the independent validator accepted the plan.

## Table Mode and Chair Mode

Same guest lists in both modes. Each plan is checked by the independent validator; "hard violations" is the total over all runs.
Families count as together in Table Mode when they share one table, and in Chair Mode when they sit in touching chairs (side by side or directly behind). These are different tests, so do not compare the two percentages directly.

| Mode | Scenario | Attending | Seats | Runs | Median ms | Max ms | Seated | Complete | Hard violations | Wheelchair users in verified spaces | Families together |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Table | T01 sample wedding | 428 | 440 | 7 | 361 | 568 | 100.0% | 7/7 | 0 | 35/35 | 479/525 (91%) |
| Chair | T01 sample wedding | 428 | 480 | 7 | 1240 | 1253 | 100.0% | 7/7 | 0 | 35/35 | 514/525 (98%) |
| Table | 100 synthetic guests | 100 | 110 | 5 | 44 | 50 | 100.0% | 5/5 | 0 | 4/4 | 103/103 (100%) |
| Chair | 100 synthetic guests | 100 | 112 | 5 | 160 | 168 | 100.0% | 5/5 | 0 | 4/4 | 103/103 (100%) |
| Table | 500 synthetic guests | 500 | 540 | 5 | 256 | 286 | 100.0% | 5/5 | 0 | 32/32 | 482/486 (99%) |
| Chair | 500 synthetic guests | 500 | 552 | 5 | 1145 | 1170 | 100.0% | 5/5 | 0 | 32/32 | 486/486 (100%) |
| Table | 1,000 synthetic guests | 1000 | 1070 | 5 | 705 | 776 | 100.0% | 5/5 | 0 | 58/58 | 951/960 (99%) |
| Chair | 1,000 synthetic guests | 1000 | 1116 | 5 | 2064 | 2101 | 100.0% | 5/5 | 0 | 58/58 | 960/960 (100%) |
| Table | 1,200 synthetic guests | 1200 | 1280 | 5 | 884 | 1181 | 100.0% | 5/5 | 0 | 74/74 | 1151/1160 (99%) |
| Chair | 1,200 synthetic guests | 1200 | 1332 | 5 | 2524 | 2556 | 100.0% | 5/5 | 0 | 74/74 | 1160/1160 (100%) |
| Table | 2,000 synthetic guests | 2000 | 2130 | 3 | 2653 | 3032 | 100.0% | 3/3 | 0 | 66/66 | 1162/1172 (99%) |
| Chair | 2,000 synthetic guests | 2000 | 2208 | 3 | 4430 | 4501 | 100.0% | 3/3 | 0 | 66/66 | 1172/1172 (100%) |
| Table | Expected to be incomplete: no space verified | 428 | 440 | 1 | 333 | 333 | 98.8% | 0/1 | 0 | 0/5 | 67/75 (89%) |
| Chair | Expected to be incomplete: no space verified | 428 | 480 | 1 | 1238 | 1238 | 98.8% | 0/1 | 0 | 0/5 | 70/75 (93%) |
| Table | Expected to be incomplete: 4 tables too few | 428 | 400 | 1 | 903 | 903 | 92.3% | 0/1 | 0 | 5/5 | 58/75 (77%) |
| Chair | Expected to be incomplete: 40 chairs too few | 428 | 384 | 1 | 1273 | 1273 | 88.6% | 0/1 | 0 | 5/5 | 36/75 (48%) |

Runs that hit the 8 s limit: 0. The "expected to be incomplete" rows show that the solver leaves guests unseated, and says why, when no safe seat exists.

## Memory and record size

DynamoDB allows 400 KB per item; the app refuses to save above 380 KB.

| Mode | Scenario | Heap MB | Event record KB | Plan version record KB |
|---|---|---:|---:|---:|
| Table | T01 sample wedding | 20 | 59 | 73 |
| Chair | T01 sample wedding | 30 | 51 | 63 |
| Table | 100 synthetic guests | 31 | 12 | 14 |
| Chair | 100 synthetic guests | 33 | 10 | 12 |
| Table | 500 synthetic guests | 30 | 57 | 65 |
| Chair | 500 synthetic guests | 35 | 48 | 56 |
| Table | 1,000 synthetic guests | 39 | 115 | 129 |
| Chair | 1,000 synthetic guests | 32 | 95 | 111 |
| Table | 1,200 synthetic guests | 51 | 138 | 155 |
| Chair | 1,200 synthetic guests | 42 | 114 | 133 |
| Table | 2,000 synthetic guests | 52 | 233 | 262 |
| Chair | 2,000 synthetic guests | 62 | 191 | 223 |

## Browser and AWS Lambda

The times above are Node on one laptop, running the same code as the browser. See `docs/evidence/browser-benchmark.json` for times inside Chrome.
**AWS Lambda: not measured.** It needs a signed-in account on the deployed app. The seating screen shows the Lambda compute time after each signed-in solve.

## In Chrome (one run each, includes test-tool overhead)

Measured with `npm run benchmark:browser` in Chrome 159.0.8154.108. These use a simpler imported guest list than the table above, so the solver times differ.

| Mode | Guests | Import CSV ms | Find guest in list ms | Solver ms | Generate to result ms | Draw map ms | Find guest on map ms | Seated |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Table | 100 | 49 | 9 | 41 | 112 | 35 | 4 | 100/100 |
| Chair | 100 | 37 | 8 | 51 | 108 | 34 | 5 | 100/100 |
| Table | 500 | 273 | 9 | 156 | 226 | 34 | 7 | 500/500 |
| Chair | 500 | 268 | 10 | 257 | 338 | 50 | 7 | 500/500 |
| Table | 1000 | 267 | 8 | 372 | 835 | 60 | 7 | 1000/1000 |
| Chair | 1000 | 270 | 8 | 473 | 829 | 72 | 14 | 1000/1000 |
| Table | 1200 | 268 | 9 | 528 | 836 | 58 | 8 | 1200/1200 |
| Chair | 1200 | 268 | 9 | 582 | 830 | 79 | 12 | 1200/1200 |
| Table | 2000 | 264 | 8 | 1803 | 2354 | 56 | 10 | 2000/2000 |
| Chair | 2000 | 266 | 8 | 1045 | 1336 | 140 | 21 | 2000/2000 |

## Emergency repair vs fresh re-solve (same input, same baseline plan)

"Moved" counts previously seated, still-attending guests whose table or chair changed or who lost their seat.

| Mode | Incident | Min-disruption moved | Max-comfort moved | Fresh re-solve moved | Retention (min-disruption) | Status | Time for both options + fresh (ms) |
|---|---|---:|---:|---:|---:|---|---:|
| Table | T09 occupied accessible table loses access | 3 | 6 | 400 | 99.3% | FEASIBLE_COMPLETE | 1196 |
| Table | T10 family cancels + late family of 5 | 0 | 2 | 395 | 100.0% | FEASIBLE_COMPLETE | 934 |
| Table | T11 late couple (no cancellation) | 0 | 0 | 418 | 100.0% | FEASIBLE_COMPLETE | 1191 |
| Table | T12 20 cancellations | 0 | 11 | 394 | 100.0% | FEASIBLE_COMPLETE | 684 |
| Table | T08 heater H1 fails | 0 | 13 | 399 | 100.0% | FEASIBLE_COMPLETE | 1210 |
| Table | T14 heater H3 fails + late family of 3 | 0 | 5 | 406 | 100.0% | FEASIBLE_COMPLETE | 954 |
| Table | T13 family cancels + an occupied table closes | 9 | 9 | 380 | 97.8% | FEASIBLE_COMPLETE | 794 |
| Chair | Left walkway blocked (1 wheelchair users on it) | 2 | 10 | 418 | 99.5% | FEASIBLE_COMPLETE | 3126 |
| Chair | Centre aisle blocked | 5 | 11 | 422 | 98.8% | FEASIBLE_INCOMPLETE | 3139 |
| Chair | Late couple | 0 | 0 | 413 | 100.0% | FEASIBLE_COMPLETE | 3103 |
| Chair | Family cancels + late family of 5 | 0 | 0 | 414 | 100.0% | FEASIBLE_COMPLETE | 3105 |
| Chair | Heater H1 fails | 0 | 12 | 418 | 100.0% | FEASIBLE_COMPLETE | 3093 |
| Chair | Row E (24 chairs) closed | 24 | 47 | 415 | 94.4% | FEASIBLE_COMPLETE | 3106 |

## Baseline (v1 solver, measured earlier on a Linux machine)

From `docs/evidence/baseline-audit.txt` (v1 solver): an occupied accessible table losing access made the v1 repair move **105** guests (fresh solve 409);
with no accessible tables v1 reported a misleading "hall is short on seats".
