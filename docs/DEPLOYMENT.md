# AWS deployment runbook (D01–D03)

Status: **deployed** to Amplify Hosting in `us-east-1`: https://main.d1bmjl27zv34cs.amplifyapp.com/. On 20 Dec 2026 the site loaded with the backend configured and the public guest lookup answered through AppSync. The signed-in items in the checklist below (Cognito, DynamoDB, the solve Lambda, Bedrock) have **not** been checked yet. Record evidence in `docs/IMPLEMENTATION_LOG.md` before claiming them.

## D01 — Sandbox

1. **Account and budget.** Use an account you are allowed to provision in. Set an AWS Budgets alert first; alerts are not a hard cap.
2. **Region.** `us-east-1` matches the default model profile `us.amazon.nova-lite-v1:0`. For Mumbai (`ap-south-1`), change `BEDROCK_MODEL_ID` in `amplify/functions/parse-rules/resource.ts` to `apac.amazon.nova-lite-v1:0`. The IAM policy in `backend.ts` follows that constant automatically.
3. **Bedrock access.** In the Bedrock console, check Model access / availability of **Amazon Nova Lite** in your region and account. Try it once in the playground with synthetic text.
4. **Credentials.** Prefer IAM Identity Center:
   ```bash
   aws configure sso            # profile name e.g. baaratmap-dev
   aws sso login --profile baaratmap-dev
   aws sts get-caller-identity --profile baaratmap-dev   # confirm the account/role
   ```
5. **Local checks, then sandbox.**
   ```bash
   npm install
   npm run typecheck && npm test && npm run build
   npx ampx sandbox --profile baaratmap-dev     # first run may ask to bootstrap CDK: yes
   # new terminal, after "Deployment completed":
   npm run dev
   ```
   `amplify_outputs.json` is generated and git-ignored. Do not commit it.

### Sandbox verification checklist (record each result)
- [ ] Sign up two test users (A, B) with throwaway emails. The status badge shows "Signed in".
- [ ] As A, create the sample event, generate a plan, and check that the run line says **AWS Lambda** with a request id. Find that id in CloudWatch for `solve-seating`.
- [ ] Rules step: "Read by Amazon Bedrock" with a request id. A log line in `parse-rules` shows `status: OK` and contains **no names or rule text**.
- [ ] Publish, create guest links, and open one on a **different phone**. Check that the correct table shows.
- [ ] As B: the event list is empty. Calling `plannerQuery(op:"getEvent", payload:{eventId:<A's id>})` returns `NOT_FOUND`.
- [ ] Edit an RSVP as A: the plan shows out of date and publishing is refused. The guest phone still shows the old version until a republish.
- [ ] Force a failure (temporarily remove Bedrock access, or turn off networking): the UI says **fallback**, not AWS.
- [ ] DynamoDB tables (Event / PlanVersion / Invitation) contain items. Invitation items have `tokenHash` only.

- [ ] Switch a wedding to **Chairs in rows**, generate and publish. The run line says **AWS Lambda**, the CloudWatch line has `seatingMode: chair`, and the guest link shows a row and chair.

Known risks on first deploy, in rough order of likelihood:
- How AppSync delivers `a.json()` arguments (handled: both string and object are accepted).
- The Cognito owner string format (`sub::username`) used by the `owner` field.
- GSI names `byOwner` / `byEvent` / `byTokenHash` / `byEventId` (named explicitly in the schema).

## D02 — GitHub + Amplify Hosting
1. Push the repo (no `amplify_outputs.json`, no credentials, synthetic data only).
2. Amplify console → **Create new app** → GitHub → choose the repo and branch. Amplify detects Gen 2 and uses `amplify.yml`, which runs typecheck and tests before `pipeline-deploy`, then builds `dist`.
3. Guest links use hash routes (`/#/invite/<token>`), so no SPA rewrite rule is needed.
4. Security headers are set in `customHttp.yml` (`Referrer-Policy: no-referrer`, `nosniff`, `X-Frame-Options: DENY`, no-store on `index.html`).
5. Re-run the sandbox checklist against the HTTPS URL, then put the URL in the README.

### Chair Mode update
- **No database migration.** The layout is an optional part of the existing event record. Weddings and published plans saved earlier have no such part and stay in Table Mode.
- **Deploy the backend and frontend together**, which the normal Amplify Gen 2 branch build does. An older `solve-seating` Lambda does not know about chairs. The app refuses its result, solves in the browser and labels it as a browser run. Saving or publishing chairs to AWS needs the new `plan-ops`.
- **Rolling back** to a version without Chair Mode is safe for table weddings. Do not open or publish chair weddings with the old version.
- A Gen 3 preview (`amplify.jsonc`) builds the frontend only.

### BaaratMap release update
- **No database migration.** Records, table names and API operations are unchanged. Weddings saved in a browser keep working because the storage keys keep their old name.
- **The package is now called `baaratmap`.** The hosted app is identified by its Amplify app id and branch, so this does not touch it. A personal `npx ampx sandbox` uses the package name: delete an old sandbox before you pull this change, or it stays behind as a separate stack.
- **Deploy frontend and backend together** (the normal branch build). An older backend also works; it lists every version.

## D03 — Operate safely
- Use synthetic data for the public demo.
- The AppSync API key used by guest links has its own expiry (see `amplify/data/resource.ts`). Renew it before it lapses, or every guest link stops working.
- Invitation links expire after 30 days by default. "Create new links" revokes the old set; "Revoke all links" is available.
- Delete an event in the UI to remove its versions and invitations from DynamoDB.
- Not configured yet (recommended before real use): CloudWatch log retention and alarms, AppSync WAF / rate limiting, and Lambda reserved concurrency (check the account concurrency quota first).
- Cleanup after the competition, only with the owner's approval:
  ```bash
  npx ampx sandbox delete --profile baaratmap-dev
  ```
  For hosting, delete the app in the Amplify console.
