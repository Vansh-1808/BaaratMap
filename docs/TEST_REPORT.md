# Test report

**Run date:** 18 Dec 2026
**Environment:** Linux, 2 vCPU Xeon @ 2.3 GHz, Node 22.23.5, Chrome (system build) via Playwright 1.5x
**Mode:** local only — no AWS account was available

| Suite | Command | Result | Raw output |
|---|---|---|---|
| Type check (app + backend) | `npm run typecheck` | ✅ exit 0 | `evidence/typecheck.txt` |
| Legacy regression suite (original) | `npx tsx scripts/test-solver.ts` | ✅ All checks passed | `evidence/unit-test-output.txt` |
| Unit / integration (Vitest) | `npx vitest run` | ✅ 83/83 in 4 files | `evidence/unit-test-output.txt` |
| End-to-end (Playwright, production build, local demo mode) | `npm run build && PW_CHROME=… npx playwright test` | ✅ 13/13 | `evidence/e2e-output.txt`, `evidence/e2e-results.json` |
| Clean checkout | copy tracked files → `npm install` → typecheck → test → build | ✅ | — |
| Offline infrastructure synth | `npx cdk synth --app 'npx tsx amplify/backend.ts' …` | ✅ (warnings only) | `evidence/cdk-synth.txt` |
| Credential / personal-data scan | grep patterns over tracked files | ✅ no matches | `evidence/security-scan.txt` |
| Benchmarks | `npm run benchmark` | measured | `BENCHMARKS.md`, `evidence/benchmark.json` |

## Blueprint scenario matrix (T01–T30)

| ID | Scenario | Where verified | Result |
|---|---|---|---|
| T01 | Original 428-attendee sample | legacy suite; `a03` "validates independently"; `b-core` 8 seeds; E2E journey | ✅ 428/428, valid, complete |
| T02 | Small event (100) | benchmark | ✅ 7/7 complete & valid, median 86 ms |
| T03 | 400+ and 1,000 guests (+2,000 limit) | benchmark | ✅ 1,000: median 869 ms; 2,000: median 4,153 ms; all complete & valid |
| T04 | No accessible tables | `a03` T04; E2E B04 (unverified) | ✅ accessibility cause, incomplete, publish blocked |
| T05 | Tight wheelchair footprint / blocked path | `a03` wheelchair spaces; `b-core` infeasible repair; E2E invalid move | ✅ no invalid placement; precise reason |
| T06 | Insufficient total seats | `a03` T06 | ✅ shortfall quantified |
| T07 | All tables cold; mandatory warmth | `a03` T07 + mandatory warm unseated (proven) | ✅ |
| T08 | Heater failure | `b-core` comfort + T08/T14; E2E journey | ✅ only tables in reach change; valid repair |
| T09 | Occupied accessible table loses access | `b-core` T09; benchmark | ✅ moved 3 vs fresh 400 vs v1 baseline 105 |
| T10 | Late family of 5 after cancellation | `b-core` T10; benchmark | ✅ 0 moved, 100% retained |
| T11 | Late couple, no cancellation | legacy; `b-core` T11; benchmark | ✅ couple together, 0 moved |
| T12 | 20 cancellations | `b-core` T12; benchmark | ✅ cancelled = 20, 100% retained |
| T13 | Table removed with assignments | `b-core` T13; benchmark | ✅ displaced guests relocated (9 moved, 97.8% retained) |
| T14 | Late family + heater outage | `b-core` T14; benchmark | ✅ valid, affected tables listed |
| T15 | Contradictions / impossible locks | `a03` contradictions + lock to closed table | ✅ explained, never "complete" |
| T16 | Large family, caregiver, keep-apart | `b-core` B02 | ✅ |
| T17 | Malformed CSV / ids / JSON / settings | `a02` (16 tests); E2E T17 | ✅ row/field identified |
| T18 | Bounded requests, repeated clicks | `a02` size limits; solver time budget; E2E repeated clicks | ✅ (cloud timeout path not exercised) |
| T19 | Edit after solve | `a06` stale; E2E T19 | ✅ stale, publish blocked |
| T20 | Manual edit, invalid move, lock, rollback | E2E (2 tests); `b-core` pin | ✅ |
| T21 | Bedrock English / Hindi / Hinglish | offline parser tests (English + Hinglish) | ⚠️ partial — real Bedrock **not run** (no AWS) |
| T22 | Ambiguous / unknown name, malformed response | `b-core` B05 | ✅ (offline; schema rejection unit-tested) |
| T23 | Bedrock or Lambda unavailable | fallback code paths labelled | ⚠️ not exercised against real AWS |
| T24 | Two authenticated users | `a06` ops isolation (same code the Lambda runs) | ✅ locally · ❌ not verified on AWS |
| T25 | Invite token valid / wrong / expired / revoked | `a06`; E2E T25 | ✅ |
| T26 | Invite across draft and new publish | `a06`; E2E journey | ✅ |
| T27 | Export / print / CSV metadata | `a02` CSV safety; manual print check | ✅ CSV · ⚠️ print layout checked visually only |
| T28 | 390 px / desktop / keyboard | E2E ux.spec (overflow at 3 widths, keyboard, accessible names) | ✅ automated subset; screen-reader pass not done |
| T29 | Fresh cloud sandbox + production URL | — | ❌ BLOCKED (no AWS credentials) |
| T30 | First-time planner usability session | — | ❌ NOT DONE (needs real people) |

## Bugs found by tests and fixed in this session
1. **Invalid plan returned when mandatory rules contradict** (`a03` contradictions). The last-resort repair now loops until the validator passes.
2. **Verified-access fix left 3 wheelchair users unseated** (`b-core` B04). Eviction sent displaced guests to "unseated"; they now go to their best alternative table.
3. **Exact full names treated as guesses** (legacy suite). "Kamala Kapoor" vs "Kamala Kapoor 2" — an exact unique full name now resolves.
4. **Emergency approval used different late-guest ids than the preview** (code review). The incident input is now frozen at preview.
5. **Sample venue unrealistic** (40/44 tables warm). Comfort base and radii tuned to 24/17/3.
6. **"Move to…" offered full tables without saying so** (E2E). The list now shows free seats.

## Known issues
- `npm ci` fails lockfile validation in the Amplify CLI dependency tree (`zod`, `@opentelemetry/core`). Reproduced with a freshly generated lockfile; CI uses `npm install` against the lockfile.
- Real AWS behaviour (Cognito, AppSync argument encoding, DynamoDB adapter, Bedrock) is unverified. See `DEPLOYMENT.md`.

---

## UI/UX refinement pass — results (2026-12-19)
| Check | Result |
|---|---|
| `npm run typecheck` (app + shared + amplify) | pass (`docs/evidence/typecheck.txt`) |
| `npm test`: legacy solver suite + Vitest | legacy "All checks passed"; Vitest 83/83 (`docs/evidence/unit-test-output.txt`) |
| Playwright E2E (Chrome) | 13/13 passed (`docs/evidence/e2e-output.txt`) |
| `npm run build` | pass |
| Screenshot walk: welcome, guests, venue, rules, seating, table drawer, publish, wedding day (incident + results), guest invite at 1440 / 1024 / 768 / 390 px | 44 screenshots; horizontal overflow 0 at every width; no page errors. Inspected by eye; regressions fixed (see the implementation log). |

Note: full-page screenshots draw fixed toasts at their viewport position partway down the page; on screen they sit bottom-right and do not cover content.

---

## Landing page redesign — results (2026-12-19)
| Check | Result |
|---|---|
| `npm run typecheck` | pass |
| `npm test`: legacy suite + Vitest | "All checks passed"; 83/83 |
| Playwright E2E (Chrome) | 13/13 passed. Selectors updated to `/Try a sample wedding/i` for the new title-case button. |
| Visual check at 1440 / 1024 / 768 / 390 px | Hero at several animation phases, the full page after scroll reveals, and the plan form. Horizontal overflow 0 at every width, no page errors, both CTAs visible without scrolling. Screenshots: `docs/evidence/ui-landing-*.png` |
| Reduced motion | Static final states, no petals or confetti (`docs/evidence/ui-landing-reduced-motion.png`) |

---

## Fixes from the review of the hosted site — results (2026-12-20)
Environment: macOS, Apple M1 Pro, Node 26.10.0, installed Chrome. No AWS account was used.

| Check | Result |
|---|---|
| `npm run typecheck` | pass |
| `npm test`: legacy suite + Vitest | "All checks passed"; 123/123 (34 new in `tests/review-fixes.test.ts`) |
| `npm run build` | pass |
| Playwright E2E (Chrome, local demo mode) | 15/15 passed (2 new in `safety.spec.ts`) |
| Build with a placeholder `amplify_outputs.json` (the hosted situation) | a guest link made without signing in opens its table; the sign-in box uses the site's colours |
| Benchmarks | re-measured, see `BENCHMARKS.md` |
| Signed-in path on AWS | not tested |

---

## Chair Mode, capacity check and bulk verification — results (2026-12-20)
Environment: macOS, Apple M1 Pro, Node 26.10.0, installed Chrome, local demo mode.

| Check | Before | After |
|---|---|---|
| `npm run typecheck` (app and Amplify backend) | pass | pass |
| Legacy regression suite | all passed | all passed |
| Vitest | 123/123 | 164/164 |
| Playwright E2E | 15/15 | 19/19 |
| Production build | pass | pass |
| `npm audit --omit=dev` | not run | 0 vulnerabilities |

| Scenario | Table Mode | Chair Mode | Where |
|---|---|---|---|
| Wedding from sample to publish and guest link | pass | pass | `journey.spec.ts`, `chairs.spec.ts` |
| Same CSV imported again keeps ids | pass | pass | `review-fixes`, `chair-mode` |
| Too few seats: clear warning, nothing unsafe | pass | pass | `chair-mode`, `capacity-apply`, benchmark |
| Unverified spaces are never used | pass | pass | `chair-mode`, `chairs.spec.ts` |
| Families together, keep-apart respected | pass | pass | `chair-mode`, legacy suite |
| Late guest, blocked aisle, heater failure | pass | pass | benchmark, `chair-mode` |
| Other users refused, rollback keeps history | pass | pass | `chair-mode`, cloud operation tests |
| Cloud failure falls back and is labelled as browser | not repeated | pass | `cloud-fallback` |
| Switching to chairs and back | tables and plan unchanged | | `chairs.spec.ts` |

### AWS
| Check | Result |
|---|---|
| Hosted site loads; an unknown invitation link is refused | pass (in a browser, 20 Dec 2026) |
| `createEvent` routing | covered by handler tests only; not confirmed on the deployed backend |
| Lambda handlers run locally, including refusing a caller with no identity | pass |
| Cognito sign-in, DynamoDB saves, solve Lambda, Bedrock, CloudWatch on the deployed app | **not tested**: needs a signed-in account |
| Lambda solve times | **not measured** |

---

## Final polish before release (2026-12-20, branch `polish/baaratmap-release`)
Environment: macOS, Apple M1 Pro, Node 26.10.0, installed Chrome. Nobody was signed in to AWS.

| Check | Result |
|---|---|
| `npm run typecheck`, `npm run build` | pass |
| Legacy solver suite | "All checks passed" |
| Vitest | 174/174 in 10 files |
| Playwright | 20/20 |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `npm audit` including build tools | 62 (7 critical), in packages that are not shipped to the browser; automatic fixes are breaking, so not applied |
| Secret scan: files, git history, local build, live bundle | no AWS secrets. The public AppSync guest key is in the bundle by design |
| 390, 768 and 1440 px in both modes: guests, venue, rules, seating, publish, guest page, wedding day | no page overflow, no page errors |

### 428-guest sample in Chrome
| Result | Table Mode | Chair Mode |
|---|---|---|
| Seated | 428/428 | 428/428 |
| Wheelchair users in verified spaces | 5/5 | 5/5 |
| Families together | 67/75 (6 are too big for one table) | 74/75 |
| Elders in warm seats | 37/43 | 42/43 |
| Solver time | 315 ms | 276 to 282 ms |

Emergencies on this sample, replayed in Node: each of the 6 heaters failing and each accessible table or walkway blocked. Minimum disruption moved 0 to 5 guests; a fresh re-solve moved 392 to 424. The earlier live result of 7 moved against 416 (98.3%) falls in the same range, but its exact incident was not recorded, so that pair was not reproduced.

### Before and after
| | Before | After |
|---|---|---|
| First guest links for 2,000 households, 5 ms per simulated write | 12.6 s | 0.6 s |
| Replacing those links (the Lambda limit is 20 s) | 25.1 s | 1.1 s |
| Opening a wedding with many large versions | grows without limit; about 20 versions of 2,000 guests pass the 5 MB reply limit | reply kept near 3 MB |
| Scrolling the map with one finger on a phone | did not scroll | scrolls |

### Live API without signing in
| Call | Result |
|---|---|
| Guest lookup with a wrong token | refused, no detail |
| Planner query, planner mutation, solve, Bedrock, list weddings, list invitations, with the guest key | all "Unauthorized" |
| Any call with no key | 401 |

**Not verified:** sign-up and sign-in, DynamoDB saves and recovery, Lambda solve times, Bedrock, publish and rollback on AWS, QR links across devices, `createEvent` on the deployed backend, CloudWatch logs, and isolation between two real accounts. These need a signed-in test account.
