# 🪔 Shaadi Seating Solver

![Shaadi Seating Solver](docs/screenshot.png)

**Seat 400 guests at a winter wedding in under a second.** Grandparents get warm spots away from the draughty entrance, wheelchair users get accessible aisle tables with space for the chair, families sit together, and those two uncles end up at separate tables. When a family RSVPs at the last minute, re-solve and only a handful of people move.

Built for **AWS Winter Hacks 2026** (WeMakeDevs × AWS Builder Center, Bharat Builds Tour). Theme: *Winter and the Festive Season*.

---

## The problem

Indian winter weddings are big (300–1000 guests), cold (open lawns, shamianas, a heater or two), and full of unwritten rules:

- Dadi and Nani shouldn't be by the gate where the December wind comes in.
- A wheelchair needs the space of two chairs and an aisle, not the middle of a crowded row.
- Families want to sit together, VIPs near the mandap.
- *Ramesh uncle and Suresh uncle must not share a table.* Everybody knows why.
- Then, the day before, a family of five confirms and another cancels, and the whole chart has to be redone by hand.

Planners do this on paper or in Excel over several evenings. Getting it wrong is visible and embarrassing.

## What it does

1. **Guest list.** Upload a CSV (`name,family,side,tags,rsvp`) or load the 400-guest sample. Tags: `elder`, `wheelchair`, `vip`, `kid`.
2. **Hall.** Generate rows of round tables. The front row is near the stage, the back row is by the entrance (draughty), and aisle-end tables are wheelchair accessible. Click a table to change its zone or capacity.
3. **Rules in plain English.** Type wishes the way families say them, for example *"Keep Ramesh uncle and Suresh uncle apart"*, *"Dadi near the stage"* or *"Keep Saraswati Iyer away from the door"*. **Amazon Bedrock (Nova Lite)** turns them into structured rules. Indian honorifics are understood (uncle, aunty, dadi, nani, mama and others), and ambiguous names are flagged instead of guessed.
4. **Solve.** An optimiser seats everyone and then explains what it could not do, for example "Kapoor family (16) is bigger than one table, seated across T1, T2, T5".
5. **Last-minute RSVP.** Add, cancel or mark someone as maybe, then click **Re-solve, keep seats stable**. The solver penalises moving anyone who was already seated, so the printed chart barely changes. Moved guests are highlighted.
6. **Save, export and print.** Save plans to DynamoDB, export a CSV for the caterer, or print the hall chart.

## How the solver works

| Rule | Type | How it's handled |
|---|---|---|
| Table capacity (a wheelchair counts as 2 seats) | **Hard** | 10,000-point penalty per extra seat |
| Wheelchair → accessible table only | **Hard** | 10,000-point penalty |
| "Keep apart" pairs | **Hard** | 10,000-point penalty |
| Typed wishes: warm spot, near stage, sit together | Strong soft | 120–400 points |
| Elders away from draughty / normal tables | Soft | 60 / 15 points |
| Families at one table | Soft | pairwise pull, normalised by family size |
| VIPs near stage | Soft | 10 points |
| Don't move already-seated guests (re-solve) | Soft | 12 points per moved guest |

The search runs in three stages:

1. **Greedy start.** The hardest guests go first (wheelchair users, people in keep-apart rules, elders, then big families).
2. **Simulated annealing** with three kinds of step: *move* one guest, *swap* two guests, and *family block move*, which brings a family to one table and swaps the displaced guests out. Each step's cost change is calculated incrementally from the moved guest's neighbours only, so about 600,000 steps finish in about 0.2 s for 430 guests.
3. **Polish.** Local search with *eviction moves*, which seat someone at a full table and move the cheapest-to-move occupant out, plus a *regroup* pass for families that are still split.

If the hall really is too small, guests are left **unseated** and reported. Hard rules are never broken quietly.

`npm test` runs regression checks covering the rules, wheelchairs, capacity, re-solve stability, a late couple sitting together, and a hall that is too small.

## Architecture (AWS)

```mermaid
flowchart LR
  U[Planner in browser<br/>React + Vite] -->|GraphQL| A[AWS AppSync<br/>Amplify Data]
  A -->|solveSeating| L1[AWS Lambda<br/>seating optimiser]
  A -->|parseRules| L2[AWS Lambda<br/>rule parser]
  L2 -->|Converse API| B[Amazon Bedrock<br/>Nova Lite]
  A -->|SeatingPlan model| D[(Amazon DynamoDB)]
  H[AWS Amplify Hosting] --> U
```

- **AWS Amplify Gen 2**: infrastructure as TypeScript (`amplify/`), hosting and CI/CD from GitHub.
- **AWS AppSync + DynamoDB**: the `SeatingPlan` model stores saved plans.
- **AWS Lambda**: `solve-seating` runs the optimiser. `parse-rules` calls Bedrock.
- **Amazon Bedrock (Nova Lite)**: turns plain-English wishes into structured rules. Its output is validated so it can only refer to real guest IDs. If Bedrock is unavailable it falls back to a built-in parser.

The same solver code (`shared/`) runs in Lambda and in the browser, so the app still works offline or before the backend is deployed. The badge at the top right shows which mode you're in.

## Project layout

```
amplify/                 # AWS backend (Amplify Gen 2)
  backend.ts             # wires data + functions, grants Bedrock access
  data/resource.ts       # GraphQL schema: SeatingPlan model + solveSeating/parseRules queries
  functions/solve-seating/   # Lambda: optimiser
  functions/parse-rules/     # Lambda: Bedrock rule parser
shared/                  # used by both Lambda and the browser
  solver.ts              # the optimiser
  rules.ts               # offline English-rule parser + LLM output validation
  csv.ts, types.ts
src/                     # React app
public/sample-guests.csv # 434-row sample wedding (428 attending)
scripts/                 # sample generator + solver tests
```

## Run it locally (2 minutes)

You need Node.js 20 or later.

```bash
npm install
npm run dev        # open http://localhost:5173
npm test           # solver regression tests
```

Click **Load sample wedding**, then go to **Rules** and click **Understand rules**, then click **Solve seating**.

## Deploy to AWS

### 1. AWS access
Set up AWS credentials on your machine. Either use an IAM Identity Center user, or `aws configure` with an IAM user that has the `AmplifyBackendDeployFullAccess` policy. Use the **us-east-1** region. The Bedrock model ID `us.amazon.nova-lite-v1:0` is a US cross-region profile; for Mumbai, change it to `apac.amazon.nova-lite-v1:0` in `amplify/functions/parse-rules/resource.ts`.

### 2. Bedrock model access
Open the AWS Console, go to **Amazon Bedrock → Model access**, and make sure **Amazon Nova Lite** is enabled in your region.

### 3. Cloud sandbox (for development)
```bash
npx ampx sandbox       # deploys AppSync, Lambda and DynamoDB; writes amplify_outputs.json
npm run dev            # badge now shows "Connected to AWS"
```
The first run may ask to bootstrap CDK in the account. Say yes.

### 4. Production hosting
1. Push this repo to a **public GitHub repository**.
2. In the AWS Console, go to **AWS Amplify → Create new app → GitHub**, then pick the repo and branch.
3. Amplify detects Gen 2 and uses `amplify.yml`, which deploys the backend and then the frontend. You get a public `*.amplifyapp.com` URL.

## Sample CSV

```csv
name,family,side,tags,rsvp
Kamala Kapoor,Kapoor (Groom family),groom,elder;wheelchair;vip,yes
Ramesh Kamath,Kamath,groom,elder,yes
Suresh Kamath,Kamath,groom,elder,yes
Priya Verma,Office friends (bride),bride,,maybe
```

## Ideas for later
- Drag-and-drop manual overrides with "pin this guest" locks.
- Diet-aware tables (Jain / vegetarian / no onion-garlic) so caterers can plan by table.
- WhatsApp "your table is T12" messages through Amazon SNS / End User Messaging.
- Seat-level layout (who sits next to whom), not just tables.
