import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { usePlanner, type Planner } from './lib/usePlanner';
import { cloudBackend, localBackend, type PlannerBackend } from './lib/backend';
import { cloudConfigured, currentUser, setStatus, signOutCloud } from './lib/cloud';
import { CloudBadge, Modal, StatusPill } from './components/common';
import { isStale } from '../shared/plan';
import { WelcomeStep } from './steps/WelcomeStep';
import { GuestsStep } from './steps/GuestsStep';
import { VenueStep } from './steps/VenueStep';
import { RulesStep } from './steps/RulesStep';
import { SeatingStep } from './steps/SeatingStep';
import { PublishStep } from './steps/PublishStep';
import { DayStep } from './steps/DayStep';

const AuthPanel = lazy(() => import('./components/AuthPanel'));

export const STEPS = [
  { key: 'guests', label: 'Guests', n: 1 },
  { key: 'venue', label: 'Venue', n: 2 },
  { key: 'rules', label: 'Rules', n: 3 },
  { key: 'seating', label: 'Seating', n: 4 },
  { key: 'publish', label: 'Publish', n: 5 },
  { key: 'day', label: 'Wedding day', n: 6 },
] as const;
export type StepKey = (typeof STEPS)[number]['key'];

export default function App() {
  const [user, setUser] = useState<string | null>(null);
  const [checking, setChecking] = useState(cloudConfigured);
  const [showAuth, setShowAuth] = useState(false);
  const [forceLocal, setForceLocal] = useState(false);

  useEffect(() => {
    if (!cloudConfigured) return;
    void currentUser().then((u) => {
      setUser(u);
      setChecking(false);
      if (u) setStatus({ state: 'signed-in', detail: 'Signed in. Cloud calls will be shown here once they succeed.', user: u });
    });
  }, []);

  const backend: PlannerBackend = user && !forceLocal ? cloudBackend : localBackend;
  if (checking) return <div className="boot">Loading…</div>;
  return (
    <>
      <PlannerApp
        key={backend.mode + (user ?? '')}
        backend={backend}
        user={user}
        onSignIn={() => setShowAuth(true)}
        onSignOut={async () => {
          await signOutCloud();
          setUser(null);
        }}
        onUseLocal={() => setForceLocal(true)}
        forceLocal={forceLocal}
        onUseCloud={() => setForceLocal(false)}
      />
      {showAuth && (
        <Modal title="Sign in to save to AWS" onClose={() => setShowAuth(false)}>
          <Suspense fallback={<p>Loading sign-in…</p>}>
            <AuthPanel
              onSignedIn={(u) => {
                setUser(u);
                setForceLocal(false);
                setShowAuth(false);
                setStatus({ state: 'signed-in', detail: 'Signed in. Cloud calls will be shown here once they succeed.', user: u });
              }}
            />
          </Suspense>
        </Modal>
      )}
    </>
  );
}

function PlannerApp(props: { backend: PlannerBackend; user: string | null; onSignIn: () => void; onSignOut: () => void; onUseLocal: () => void; onUseCloud: () => void; forceLocal: boolean }) {
  const P = usePlanner(props.backend);
  const [step, setStep] = useState<StepKey>('guests');
  const stale = P.event ? isStale(P.event, P.latest) : false;

  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => {
      if (P.saving) e.preventDefault();
    };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [P.saving]);

  return (
    <div className="app">
      <a href="#main" className="skip">Skip to content</a>
      <header className="topbar">
        <button type="button" className="brand" onClick={() => P.close()} aria-label="Shaadi Seating Solver — all events">
          <span aria-hidden>🪔</span> Shaadi Seating Solver
        </button>
        {P.event && (
          <div className="event-title">
            <span className="muted">Event</span> <b>{P.event.title}</b>
            {P.event.synthetic && <span className="pill info">Fictional sample</span>}
            {P.latest && <StatusPill status={P.latest.status} stale={stale} />}
            {P.published && <span className="pill ok">Live: v{P.published.versionNo}</span>}
            {P.saving && <span className="muted small" aria-live="polite">Saving…</span>}
          </div>
        )}
        <div className="top-right">
          <CloudBadge />
          {cloudConfigured &&
            (props.user ? (
              <>
                {props.forceLocal ? (
                  <button type="button" onClick={props.onUseCloud}>Use AWS</button>
                ) : (
                  <button type="button" onClick={props.onUseLocal}>Local demo</button>
                )}
                <button type="button" onClick={props.onSignOut}>Sign out</button>
              </>
            ) : (
              <button type="button" className="primary" onClick={props.onSignIn}>Sign in</button>
            ))}
        </div>
      </header>

      {!P.event ? (
        <main id="main" className="page">
          <WelcomeStep P={P} user={props.user} onStart={() => setStep('guests')} onSignIn={props.onSignIn} />
        </main>
      ) : (
        <>
          <nav className="steps" aria-label="Planning steps">
            <ol>
              {STEPS.map((s) => (
                <li key={s.key}>
                  <button type="button" className={step === s.key ? 'active' : ''} aria-current={step === s.key ? 'step' : undefined} onClick={() => setStep(s.key)}>
                    <span className="n">{s.n}</span> {s.label}
                    <StepHint P={P} k={s.key} />
                  </button>
                </li>
              ))}
            </ol>
          </nav>
          <main id="main" className="page">
            {step === 'guests' && <GuestsStep P={P} next={() => setStep('venue')} />}
            {step === 'venue' && <VenueStep P={P} next={() => setStep('rules')} />}
            {step === 'rules' && <RulesStep P={P} next={() => setStep('seating')} useCloud={props.backend.mode === 'cloud'} />}
            {step === 'seating' && <SeatingStep P={P} next={() => setStep('publish')} useCloud={props.backend.mode === 'cloud'} />}
            {step === 'publish' && <PublishStep P={P} next={() => setStep('day')} />}
            {step === 'day' && <DayStep P={P} goPublish={() => setStep('publish')} />}
          </main>
        </>
      )}

      <div className="toasts" aria-live="polite">
        {P.toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`} role={t.kind === 'error' ? 'alert' : 'status'}>
            <span>{t.text}</span>
            {t.details && t.details.length > 0 && (
              <ul>
                {t.details.slice(0, 5).map((d, k) => (
                  <li key={k}>{d}</li>
                ))}
              </ul>
            )}
            <button type="button" className="icon" aria-label="Dismiss" onClick={() => P.dismissToast(t.id)}>✕</button>
          </div>
        ))}
      </div>
      {P.busy && (
        <div className="busy" role="status" aria-live="polite">
          <span className="spinner" aria-hidden /> {P.busy}…
        </div>
      )}
    </div>
  );
}

function StepHint({ P, k }: { P: Planner; k: StepKey }) {
  const input = P.event!.input;
  const hint = useMemo(() => {
    if (k === 'guests') return `${input.guests.filter((g) => g.rsvp !== 'no').length}`;
    if (k === 'venue') return `${input.tables.filter((t) => t.active !== false).length} tables`;
    if (k === 'rules') return `${input.constraints.length}`;
    if (k === 'seating') return P.latest ? `v${P.latest.versionNo}` : '';
    if (k === 'publish') return P.published ? 'live' : '';
    return '';
  }, [k, input, P.latest, P.published]);
  return hint ? <span className="hint">{hint}</span> : null;
}
