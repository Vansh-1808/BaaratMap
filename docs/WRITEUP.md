# BaaratMap — competition write-up

**Live:** https://main.d1bmjl27zv34cs.amplifyapp.com/ · **Code:** https://github.com/Vansh-1808/BaaratMap

## Idea and impact
Indian winter weddings seat hundreds of guests on lawns and in tents where the cold is real. Grandparents end up by the gate, a wheelchair is squeezed between chairs with no route, and two uncles who don't speak share a table. Then RSVPs change on the day and the chart is redone by hand, or a tool reshuffles everyone and the printed chart and place cards become useless.

BaaratMap keeps the people most at risk (elderly and wheelchair users) safe and comfortable, respects family rules written the way families say them, and replans **with minimum disruption** when things change. The sample wedding and all scenarios use fictional, synthetic data. We have not yet run sessions with real planners and do not claim user results.

## Built on AWS
- **Amplify Gen 2**: TypeScript infrastructure and hosting (`amplify.yml` runs typecheck and tests before deploying).
- **Cognito**: planner accounts.
- **AppSync + DynamoDB**: events, immutable plan versions and hashed invitation tokens. Reads are owner-only; all writes go through a Lambda that checks ownership and revisions.
- **Lambda**:
  - **solve-seating**: bounded, validated optimizer
  - **plan-ops**: save, publish with server-side re-validation, rollback, invitations
  - **guest-lookup**: the only public operation; an opaque token returns one household's tables
  - **parse-rules**: calls **Amazon Bedrock (Nova Lite)**
- **Bedrock** only interprets language. A heuristic optimiser calculates the seating and a separate deterministic validator verifies it.
- **Bedrock** sees only the planner's own wish text, never the guest list. IAM is scoped to the Nova Lite inference profile.
- Structured **CloudWatch** logs carry counts and timings, with no names, rule text or tokens.
- **Status:** the site is live on Amplify Hosting in `us-east-1` with the Gen 2 backend, and the public guest lookup answers through AppSync, and planner operations are refused without signing in. The signed-in path (Cognito, DynamoDB, the solve Lambda, Bedrock) is deployed but not yet checked end to end. The app shows "AWS ✓" only after a real cloud call succeeds; otherwise it labels browser execution as such.

## Design and usability
- A six-step guided flow and one-click **sample wedding**.
- **Tables or chairs in rows**: the same editor, rules, repairs and guest links work for a seated meal and for a ceremony facing the mandap.
- A **capacity check** that warns about missing seats and wheelchair spaces before planning, and **bulk verification** that asks the planner to confirm a physical check.
- An interactive **winter comfort map** with heaters, draught and verified-access markers.
- **Draft rule cards** with an ambiguity picker: "Dadi" alone is never guessed.
- **Conflict cards** with fixes that are simulated before applying, and venue fixes that require an on-site confirmation.
- A **wedding-day command centre** with two evaluated options, a before/after map and a printable staff change list.
- A mobile **guest page** opened by QR code.
- Keyboard operable, labelled controls, responsive at 390 / 1024 / 1440 px (checked automatically).

## Execution
- **Independent validator:** every plan, including manual edits and plans sent by clients, is checked by code separate from the optimizer. Only complete, current, valid plans publish.
- **Explicit statuses:** complete / incomplete / no plan / invalid / timeout. Unseated guests carry a **proven** or **heuristic** reason.
- **Measured** on synthetic fixtures (local machine, not AWS):
  - the 428-guest sample: 428/428 seated, median 0.36 s at tables, 1.24 s in chairs
  - 2,000 guests: median 2.65 s at tables, 4.43 s in chairs, all complete and valid
  - blocked accessible aisle: **3 moves vs 105** for the original repair and **400** for a fresh re-solve
  - seven wedding-day incidents: **0–9 moves** (97.8–100% kept their table) vs 380–418 for a re-solve
- **Tests:** 174 unit/integration tests, the original regression suite and 20 end-to-end browser tests pass. They cover owner isolation, publish protection, stale-plan blocking, token scoping, CSV injection, Hinglish rules and the full sample → publish → QR → emergency → republish journey.

## AI coding tools
Claude Code (Anthropic) was used to write, test and review code. At run time the app uses Amazon Bedrock (Nova Lite) to read seating wishes; every rule it drafts needs the planner's approval.

## Limitations
Comfort is an estimate, not a temperature. Accessibility is only as good as the on-site verification. The heuristic cannot prove infeasibility except through prechecks. The signed-in cloud path still needs an end-to-end check, and no real-user feedback has been collected yet.

## What's next
An end-to-end check of the signed-in AWS path, sessions with 2–3 real planners, CloudWatch alarms and throttling, drag-and-drop guest moves, and weather-informed exposure.
