import { defineBackend } from '@aws-amplify/backend';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { Stack } from 'aws-cdk-lib';
import { auth } from './auth/resource';
import { data } from './data/resource';
import { solveSeating } from './functions/solve-seating/resource';
import { parseRules, BEDROCK_MODEL_ID } from './functions/parse-rules/resource';
import { planOps } from './functions/plan-ops/resource';
import { guestLookup } from './functions/guest-lookup/resource';

/**
 * Shaadi Seating Solver backend (AWS Amplify Gen 2)
 *  - auth:         Cognito user pool for planners
 *  - data:         AppSync API + DynamoDB tables (Event, PlanVersion, Invitation), owner-only reads
 *  - solveSeating: bounded, validated optimiser
 *  - parseRules:   Bedrock Nova Lite rule extraction (planner text only)
 *  - planOps:      all planner writes (ownership, revisions, server-side publish validation)
 *  - guestLookup:  opaque-token lookup of one household's published table
 */
const backend = defineBackend({ auth, data, solveSeating, parseRules, planOps, guestLookup });

// ---- Lambda runtime: Node.js 26 ----
// defineFunction (@aws-amplify/backend-function 1.19) only accepts runtime 18-24, so each function
// is declared with `runtime: 24` and the CloudFormation runtime is overridden to nodejs26.x here.
// Remove this block once defineFunction accepts `runtime: 26`.
const LAMBDA_RUNTIME = 'nodejs26.x';
for (const fn of [backend.solveSeating, backend.parseRules, backend.planOps, backend.guestLookup]) {
  fn.resources.cfnResources.cfnFunction.runtime = LAMBDA_RUNTIME;
}

// ---- Bedrock: only InvokeModel on the Nova Lite inference profile and its foundation model ----
const parseFn = backend.parseRules.resources.lambda;
const stack = Stack.of(parseFn);
const modelId = BEDROCK_MODEL_ID.replace(/^(us|eu|apac)\./, '');
parseFn.addToRolePolicy(
  new PolicyStatement({
    actions: ['bedrock:InvokeModel'],
    resources: [
      `arn:aws:bedrock:${stack.region}:${stack.account}:inference-profile/${BEDROCK_MODEL_ID}`,
      // a cross-region profile may route to the model in any region of its geography
      `arn:aws:bedrock:*::foundation-model/${modelId}`,
    ],
  }),
);

// ---- DynamoDB: plan-ops reads/writes the three tables; guest-lookup only reads ----
const tables = backend.data.resources.tables;
const env = (fn: { addEnvironment(k: string, v: string): void }) => {
  fn.addEnvironment('EVENT_TABLE', tables['Event'].tableName);
  fn.addEnvironment('VERSION_TABLE', tables['PlanVersion'].tableName);
  fn.addEnvironment('INVITATION_TABLE', tables['Invitation'].tableName);
};
env(backend.planOps);
env(backend.guestLookup);
for (const name of ['Event', 'PlanVersion', 'Invitation']) {
  const t = tables[name];
  t.grantReadWriteData(backend.planOps.resources.lambda);
  t.grantReadData(backend.guestLookup.resources.lambda);
  // secondary-index queries (byOwner, byEvent, byTokenHash, byEventId)
  const indexArn = `${t.tableArn}/index/*`;
  backend.planOps.resources.lambda.addToRolePolicy(new PolicyStatement({ actions: ['dynamodb:Query'], resources: [indexArn] }));
  backend.guestLookup.resources.lambda.addToRolePolicy(new PolicyStatement({ actions: ['dynamodb:Query'], resources: [indexArn] }));
}
