import { a, defineData, type ClientSchema } from '@aws-amplify/backend';
import { solveSeating } from '../functions/solve-seating/resource';
import { parseRules } from '../functions/parse-rules/resource';
import { planOps } from '../functions/plan-ops/resource';
import { guestLookup } from '../functions/guest-lookup/resource';

/**
 * Data model.
 *  - The three models exist to own DynamoDB tables. Clients can only READ their own records
 *    (owner rule); every write goes through the plan-ops Lambda, which checks ownership from the
 *    Cognito identity, validates input, recomputes plan reports and enforces revisions.
 *  - There is no public model access. The only API-key operation is `guestLookup`, which takes an
 *    opaque invitation token and returns one household's published tables.
 */
const schema = a.schema({
  Event: a
    .model({
      owner: a.string(),
      title: a.string(),
      revision: a.integer(),
      publishedVersionId: a.string(),
      data: a.json(), // full EventDoc (guests, venue, tables, rules, settings)
    })
    .secondaryIndexes((index) => [index('owner').name('byOwner')])
    .authorization((allow) => [allow.owner().to(['read'])]),

  PlanVersion: a
    .model({
      owner: a.string(),
      eventId: a.id().required(),
      versionNo: a.integer(),
      state: a.string(),
      data: a.json(), // immutable PlanVersion snapshot incl. validator report
    })
    .secondaryIndexes((index) => [index('eventId').name('byEvent')])
    .authorization((allow) => [allow.owner().to(['read'])]),

  Invitation: a
    .model({
      owner: a.string(),
      eventId: a.id().required(),
      tokenHash: a.string().required(), // SHA-256 of the token; the token itself is never stored
      data: a.json(),
    })
    .secondaryIndexes((index) => [index('tokenHash').name('byTokenHash'), index('eventId').name('byEventId')])
    .authorization((allow) => [allow.owner().to(['read'])]),

  /** Run the optimiser in Lambda. `input` is a SolveInput; returns { result, meta }. */
  solveSeating: a
    .query()
    .arguments({ input: a.json().required() })
    .returns(a.json())
    .handler(a.handler.function(solveSeating))
    .authorization((allow) => [allow.authenticated()]),

  /** Extract rule structure from the planner's own text with Amazon Bedrock (no guest list is sent). */
  parseRules: a
    .query()
    .arguments({ text: a.string().required() })
    .returns(a.json())
    .handler(a.handler.function(parseRules))
    .authorization((allow) => [allow.authenticated()]),

  /** All planner reads/writes. `op` selects the operation; `payload` is its JSON arguments. */
  plannerQuery: a
    .query()
    .arguments({ op: a.string().required(), payload: a.json() })
    .returns(a.json())
    .handler(a.handler.function(planOps))
    .authorization((allow) => [allow.authenticated()]),
  plannerMutation: a
    .mutation()
    .arguments({ op: a.string().required(), payload: a.json() })
    .returns(a.json())
    .handler(a.handler.function(planOps))
    .authorization((allow) => [allow.authenticated()]),

  /** Guest invitation lookup: opaque token -> that household's published tables only. */
  guestLookup: a
    .query()
    .arguments({ token: a.string().required() })
    .returns(a.json())
    .handler(a.handler.function(guestLookup))
    .authorization((allow) => [allow.publicApiKey()]),
});

export type Schema = ClientSchema<typeof schema>;

export const data = defineData({
  schema,
  authorizationModes: {
    defaultAuthorizationMode: 'userPool',
    apiKeyAuthorizationMode: { expiresInDays: 30 },
  },
});
