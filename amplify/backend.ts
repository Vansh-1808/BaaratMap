import { defineBackend } from '@aws-amplify/backend';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { data } from './data/resource';
import { solveSeating } from './functions/solve-seating/resource';
import { parseRules } from './functions/parse-rules/resource';

/**
 * Shaadi Seating Solver backend (AWS Amplify Gen 2)
 *  - data:         AppSync GraphQL API + DynamoDB table for saved seating plans
 *  - solveSeating: Lambda running the seating optimiser
 *  - parseRules:   Lambda that uses Amazon Bedrock to turn plain-English wishes into rules
 */
const backend = defineBackend({ data, solveSeating, parseRules });

// Allow the rule parser to call Amazon Bedrock (Nova / Claude models via the Converse API).
backend.parseRules.resources.lambda.addToRolePolicy(
  new PolicyStatement({
    actions: ['bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream'],
    resources: ['*'],
  }),
);
