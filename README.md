# 🪔 BaaratMap

> Every guest deserves a seat that feels like it was chosen for them.

Seating planner for large Indian winter weddings. It protects elderly guests from the cold, puts wheelchair users only at **verified** accessible tables, keeps families together and feuding relatives apart, and handles **wedding-day emergencies** without reshuffling hundreds of people. Guests scan a QR code and see their table, or their row and chair.

It plans both kinds of Indian wedding seating: **round tables** for the meal and **rows of chairs** facing the mandap for the ceremony.

**Live site:** https://main.d1bmjl27zv34cs.amplifyapp.com/ (choose **Try a Sample Wedding**; no account needed)

Built for **AWS Winter Hacks 2026** (WeMakeDevs × AWS Builder Center). Theme: winter and the festive season.

![Table Mode](docs/evidence/ui-seating-1440.png)

![Chair Mode](docs/evidence/ui-chairs-1440.png)

![Wedding-day repair](docs/evidence/ui-wedding-day.png)

## The problem
A 400-guest December wedding has:
- open lawns and a cold gate;
- a handful of heaters;
- grandparents who must stay warm;
- wheelchair users who need a real step-free route;
- relatives who must not share a table;
- and RSVPs that keep changing up to the last hour.

Planners redo the chart by hand, and a fresh "auto-seat" reshuffles everyone, so the printed chart and place cards become useless.

**Impact.** BaaratMap puts the guests most at risk first: elders get warm seats, and wheelchair users only get spaces a person has checked. When something breaks on the day, it moves a handful of guests instead of hundreds. In our blocked-aisle test that is 3 guests instead of 400.

## Who decides what
- **Amazon Bedrock only reads language.** It turns a sentence such as "Dadi near the heater" into a draft rule. It never sees the guest list, never chooses a seat and never approves anything.
- **A heuristic optimiser calculates the seating.** It is ordinary, repeatable code (simulated annealing), not a language model. It finds good plans quickly but does not prove they are the best possible.
- **A deterministic validator checks every plan.** It shares no search code with the optimiser. The server runs it again before anything is published.

## What it does (6 guided steps)
1. **Guests.** Import a CSV with a row-numbered preview, or edit in place. Common column titles ("Guest Name", "RSVP status") and semicolon files work; Excel workbooks are refused with instructions. Tags: elder, wheelchair, VIP, child.
2. **Venue and winter comfort.** Drag tables, heaters and the entrance. Each table gets an explainable **comfort estimate** (0–100) from heater reach and entrance draught. Accessible tables count only after someone **verifies the route on site**; many can be verified at once, after the planner confirms they were physically checked.
   - **Chairs in rows.** Switch the venue from tables to numbered chairs (A1, A2, B1…). Set the rows, chairs per row, aisles and their width, the stage side, how far apart feuding guests must be, and which chairs are reserved, unavailable or wheelchair spaces. The app first warns you which plan and locks the switch affects. Switching back keeps your tables.
   - **Capacity check.** Shows seats needed and available, wheelchair spaces needed and verified, and a suggested layout. It warns before you generate a plan and never changes the venue by itself.
3. **Rules in plain language.** English, Hinglish or common Hindi, for example *"Dadi ko heater ke paas bithao, aur Ramesh uncle aur Suresh uncle ko alag tables pe bithana."*
   - Amazon Bedrock (Nova Lite) or the built-in parser turns wishes into **draft** rules.
   - The planner approves each draft and picks the right guest when a name is ambiguous.
   - Each rule is **mandatory** or a **preference**.
4. **Seating.** Optimise, then review: metrics, a map, a table drawer, validated manual moves and locks, and **conflict cards** whose fixes are simulated before you apply them.
5. **Publish and share.** Only complete plans that pass an **independent validator** can be published, and the server re-checks. Versions are immutable, with compare and rollback. Exports: CSV roster, printed roster, QR cards per household.
6. **Wedding-day command centre.** Late family, cancellation, failed heater, blocked aisle, closed table or row. You get two evaluated repairs (minimum disruption vs maximum comfort), a recommendation, a before/after map and a staff change list, then approve and republish.

Guests open `/#/invite/<token>` on their phone and see only their household's tables or chairs from the **published** version.

## Measured results (local, synthetic data — see [docs/BENCHMARKS.md](docs/BENCHMARKS.md))

| | Result |
|---|---|
| Sample wedding (428 attending, 44 tables) | 428/428 seated, 0 mandatory violations, 5/5 wheelchair users at verified access, median 361 ms (7 seeds, Apple M1 Pro) |
| Same guests in Chair Mode (480 chairs) | 428/428 seated, 0 mandatory violations, 5/5 wheelchair users in verified spaces, median 1,240 ms |
| 1,000 / 2,000 guests, tables | median 705 ms / 2,653 ms, all plans complete and valid |
| 1,000 / 2,000 guests, chairs | median 2,064 ms / 4,430 ms, all plans complete and valid |
| Accessible aisle at an occupied table blocked | **3** guests moved, vs **105** with the original repair and **400** with a fresh re-solve |
| 7 wedding-day incidents at tables (late family, cancellations, heater failure, table closed…) | 0–9 guests moved (97.8–100% kept their table) vs 380–418 for a fresh re-solve |
| 6 wedding-day incidents in Chair Mode | 0–24 guests moved (94.4–100% kept their chair) vs 413–422. One repair, a blocked centre aisle, is correctly left **incomplete**: too few verified wheelchair spaces remain |

These are local measurements on synthetic fixtures, not AWS Lambda timings. The landing page reads the same numbers from a file that `npm run benchmark` writes, so they cannot drift apart.

## How it works
- **Optimizer (`shared/solver.ts`).** Simulated annealing with move, swap, family-block and eviction steps, using incremental costs and explicit objective tiers:
  1. mandatory rules: capacity, wheelchair space and verified access, keep-apart, locks, mandatory warm / together / near-stage
  2. seat everyone, plus declared comfort wishes
  3. stability in repairs
  4. preferences: families, elders warm, VIPs near the stage
- **Chair Mode (`shared/chairs.ts`, `chair-solver.ts`, `chair-validate.ts`).** Only the layout is stored and the chairs are derived from it. The solver places households as blocks of touching chairs, improves them with the same annealing idea, and checks keep-apart by rows or chair widths. A wheelchair user takes the space beside an aisle plus the clear chairs next to it.
- **Independent validator (`shared/validate.ts`).** Does not use the optimizer. It checks any plan, including manual edits and plans sent by a client. The optimizer's own result is validated too: anyone in a remaining violation is unseated, so a returned plan is always valid. When it is incomplete, it says why and whether that is **proven** (a counting argument in `shared/diagnose.ts`) or only a heuristic miss.
- **Comfort model (`shared/venue.ts`)**: base 55 − entrance draught (≤45) − open-air (15) + heaters (≤45), giving warm ≥ 65 and normal ≥ 45. It is an estimate, not a temperature.
- **Emergency repair (`shared/repair.ts`)**: the same solver run from the published plan with a stability tier, compared against a fresh re-solve.

## Architecture (AWS)

```mermaid
flowchart LR
  P[Planner] --> H[Amplify Hosting · React]
  G[Guest · QR link] --> H
  H --> C[Cognito]
  H --> A[AppSync]
  A --> L1[Lambda · solve-seating]
  A --> L2[Lambda · parse-rules] --> B[Bedrock · Nova Lite]
  A --> L3[Lambda · plan-ops] --> D[(DynamoDB · Event / PlanVersion / Invitation)]
  A --> L4[Lambda · guest-lookup · API key] --> D
  L1 & L2 & L3 & L4 --> W[CloudWatch logs]
```

| Service | What it does here |
|---|---|
| Amplify Hosting and Gen 2 | Serves the site and defines the backend in TypeScript |
| Cognito | Planner sign-up, sign-in and sessions |
| AppSync | The API. Planner operations need a signed-in user; the guest key can only call the guest lookup |
| Lambda | Solving, saving and publishing, reading wishes, guest lookup |
| DynamoDB | Weddings, plan versions and hashed invitation tokens |
| Bedrock (Nova Lite) | Reads wishes written in plain language |
| CloudWatch | Logs with counts and timings, without names |

- **Cognito**: planner accounts. Models are **owner-read-only**, and every write goes through `plan-ops`. It takes the owner from the Cognito identity, validates input, enforces revisions and **re-validates before publishing**.
- **guest-lookup**: the only public operation. A 256-bit token is hashed with SHA-256 and returns one household's published tables. Tokens are never stored or logged.
- **Bedrock** receives **only the planner's wish text**, never the guest list. Names are matched in the browser and every rule needs approval. IAM is scoped to the Nova Lite inference profile.
- **Same code everywhere.** Solver, validator and operations live in `shared/` and run in Lambda and in the browser. The app's **local demo mode** runs everything in the browser, and the status badge says so. It never claims AWS unless a cloud call actually succeeded.

**Deployment status:** live on AWS Amplify Hosting in `us-east-1` at https://main.d1bmjl27zv34cs.amplifyapp.com/, with the Gen 2 backend configured. The public guest lookup answers through AppSync, and the API refuses planner operations from anyone who is not signed in (checked 20 Dec 2026). The signed-in path (Cognito accounts, DynamoDB saves, the solve Lambda and Bedrock) is deployed but has not been checked end to end yet; the checklist is in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Run locally
```bash
nvm use            # Node 26 (.nvmrc)
npm install        # see "Known issues" for why not npm ci
npm run dev        # http://localhost:5173 → "Try a sample wedding"
```

### Tests
```bash
npm run typecheck
npm test                     # original regression suite + 174 Vitest tests
npx playwright install chromium && npm run build && npm run test:e2e   # 20 end-to-end tests
npm run benchmark            # writes docs/BENCHMARKS.md and the landing page numbers
npm run benchmark:browser    # times the app inside Chrome (after a build)
```

Results from the last run are in [docs/TEST_REPORT.md](docs/TEST_REPORT.md), and the task-by-task status is in [docs/IMPLEMENTATION_LOG.md](docs/IMPLEMENTATION_LOG.md).

### CSV format
```csv
name,family,side,tags,rsvp
Example Elder,Sharma (Delhi),bride,elder,yes
Example Wheelchair User,Sharma (Delhi),bride,elder;wheelchair,yes
```
Commas, semicolons or tabs can separate the columns. An optional `id` column keeps ids stable. Without it, ids come from name + family, so re-importing keeps existing seats.

## Limitations (honest)
- **Comfort zones are estimates** from heater and entrance geometry. Walk the venue.
- **Accessibility depends on a person verifying the route.** The software only enforces what you mark as verified.
- In Chair Mode, "together" means touching chairs, side by side or directly behind. Large households can span two or more rows. Wheelchair spaces must be beside an aisle or side walkway.
- Switching between tables and chairs, or changing the aisles, means the plan must be generated again and changed wheelchair spaces checked again.
- The optimizer is a **heuristic**: it cannot prove that no plan exists unless a precheck proves it, and the report says which case applies.
- The built-in reader understands English, romanised Hindi (Hinglish) and common Hindi-script wording for four rule types. It does not transliterate names: a name typed in Hindi script matches only a guest list in Hindi script. Other phrasing needs Bedrock (signed in).
- "Maximum comfort" repairs warm more elders but can split a few families. The screen states the trade-off, and minimum disruption is recommended unless the gains justify the moves.
- A signed-in wedding with a very long history lists only its newest versions and the live one. The older ones stay stored, and the screen says how many.
- Guest links made without signing in work only in the browser that created them. Sign in before sending links to guests.
- Your own weddings are not saved without signing in unless you choose to keep them in the browser. Weddings made without signing in are not copied to AWS when you sign in.
- Not yet done: an end-to-end check of the signed-in AWS path, a real-user test session, CloudWatch alarms and throttling, and drag-and-drop for individual guests.

## Known issues
- `npm ci` fails lockfile validation inside the Amplify CLI dependency tree (`zod` / `@opentelemetry/core`), even with a fresh lockfile. Use `npm install`; CI does the same.

## Project layout
```
shared/      solver, validator, diagnosis, venue comfort, schema, CSV, rules, repair, incidents, conflicts, invitations, plan/ops core
amplify/     Gen 2 backend: auth, data (3 models), Lambdas (solve-seating, parse-rules, plan-ops, guest-lookup)
src/         React app: 6 steps, floor plan, guest page, worker solver, local/cloud backends
tests/       Vitest unit/integration tests + Playwright E2E + fixtures
scripts/     legacy regression suite, sample generator, benchmark
docs/        implementation log, test report, benchmarks, deployment runbook, write-up, demo script, evidence/
```

All sample data is fictional. MIT licence.
