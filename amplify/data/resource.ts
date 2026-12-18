import { a, defineData, type ClientSchema } from '@aws-amplify/backend';
import { solveSeating } from '../functions/solve-seating/resource';
import { parseRules } from '../functions/parse-rules/resource';

const schema = a.schema({
  /** A saved seating plan (stored in DynamoDB). */
  SeatingPlan: a
    .model({
      name: a.string().required(),
      eventDate: a.string(),
      input: a.json(), // guests, tables, rules, settings
      result: a.json(), // assignment + report
    })
    .authorization((allow) => [allow.publicApiKey()]),

  /** Run the optimiser in Lambda. `input` is a SolveInput; returns a SolveResult. */
  solveSeating: a
    .query()
    .arguments({ input: a.json().required() })
    .returns(a.json())
    .handler(a.handler.function(solveSeating))
    .authorization((allow) => [allow.publicApiKey()]),

  /** Turn plain-English wishes into constraints with Amazon Bedrock. */
  parseRules: a
    .query()
    .arguments({ text: a.string().required(), guests: a.json().required() })
    .returns(a.json())
    .handler(a.handler.function(parseRules))
    .authorization((allow) => [allow.publicApiKey()]),
});

export type Schema = ClientSchema<typeof schema>;

export const data = defineData({
  schema,
  authorizationModes: {
    defaultAuthorizationMode: 'apiKey',
    apiKeyAuthorizationMode: { expiresInDays: 30 },
  },
});
