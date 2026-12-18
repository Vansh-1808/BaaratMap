import { Authenticator } from '@aws-amplify/ui-react';
import '@aws-amplify/ui-react/styles.css';
import { useEffect } from 'react';
import { ensureAmplify } from '../lib/cloud';

void ensureAmplify();

/** Cognito sign-in / sign-up (Amplify UI). Only loaded when an AWS backend is configured. */
export default function AuthPanel({ onSignedIn }: { onSignedIn: (user: string) => void }) {
  return (
    <div className="auth">
      <p className="muted">Planner accounts keep each wedding private to its owner. Guests never need an account.</p>
      <Authenticator>
        {({ user }) => <Done user={user?.signInDetails?.loginId ?? user?.username ?? 'planner'} onSignedIn={onSignedIn} />}
      </Authenticator>
    </div>
  );
}

function Done({ user, onSignedIn }: { user: string; onSignedIn: (u: string) => void }) {
  useEffect(() => onSignedIn(user), [user, onSignedIn]);
  return <p>Signed in as {user}.</p>;
}
