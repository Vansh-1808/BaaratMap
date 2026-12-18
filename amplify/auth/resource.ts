import { defineAuth } from '@aws-amplify/backend';

/** Planner sign-in (Cognito user pool, email + password). Guests never sign in; they use scoped invitation links. */
export const auth = defineAuth({
  loginWith: { email: true },
});
