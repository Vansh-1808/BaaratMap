import { seatsOf } from '../shared/chairs';
import { lazy, Suspense, useEffect, useState } from 'react';
import { usePlanner } from './lib/usePlanner';
import { cloudBackend, keepOwnWeddings, localBackend, type PlannerBackend } from './lib/backend';
import { cloudConfigured, currentUser, setStatus, signOutCloud } from './lib/cloud';
import { persistOptIn } from './lib/localRepo';
import { CloudBadge, Modal } from './components/common';
import { Icon } from './components/Icon';
import { isStale } from '../shared/plan';
import { WelcomeStep } from './steps/WelcomeStep';
import { scrollToSection } from './landing/motion';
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
  const [step, setStepState] = useState<StepKey>('guests');
  const [kept, setKept] = useState(persistOptIn.get());
  const unsaved = props.backend.mode === 'local' && !!P.event && !P.event.synthetic && !kept;
  const [visited, setVisited] = useState<Set<StepKey>>(new Set(['guests']));
  const setStep = (k: StepKey) => {
    setStepState(k);
    setVisited((v) => new Set(v).add(k));
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  };

  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => {
      if (P.saving) e.preventDefault();
    };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [P.saving]);

  const idx = STEPS.findIndex((s) => s.key === step);
  const go = (d: number) => setStep(STEPS[Math.max(0, Math.min(STEPS.length - 1, idx + d))].key);
  const done = (k: StepKey): boolean => {
    if (!P.event) return false;
    const i = P.event.input;
    const stale = isStale(P.event, P.latest);
    switch (k) {
      case 'guests':
        return i.guests.some((g) => g.rsvp !== 'no');
      case 'venue':
        return visited.has('venue') && seatsOf(i).some((t) => t.active !== false);
      case 'rules':
        return visited.has('rules');
      case 'seating':
        return !!P.latest && !stale && P.latest.status === 'FEASIBLE_COMPLETE';
      case 'publish':
        return !!P.published && P.published.id === P.latest?.id;
      default:
        return false;
    }
  };

  return (
    <div className="app">
      <a href="#main" className="skip">Skip to content</a>
      <header className={`topbar${P.event ? '' : ' landing-top'}`}>
        <button type="button" className="brand" onClick={() => P.close()} aria-label="Shaadi Seating Solver — all weddings">
          <Icon name="diya" size={22} /> <span className="brand-text">Shaadi Seating</span>
        </button>
        {P.event && (
          <div className="event-title" title={P.event.title}>
            <span className="event-name">{P.event.title}</span>
            {P.event.synthetic && <span className="tag-sample">Sample</span>}
            {P.published && <span className="tag-live" title="Version guests can see">Live v{P.published.versionNo}</span>}
            {P.saving && <span className="saving" aria-live="polite">Saving…</span>}
          </div>
        )}
        {!P.event && (
          <nav className="lp-nav" aria-label="Page sections">
            <button type="button" onClick={() => scrollToSection('features')}>Features</button>
            <button type="button" onClick={() => scrollToSection('impact')}>Impact</button>
            {P.events.length > 0 && <button type="button" onClick={() => scrollToSection('your-weddings')}>Your weddings</button>}
          </nav>
        )}
        <div className="top-right">
          <CloudBadge />
          {cloudConfigured &&
            (props.user ? (
              <>
                {props.forceLocal ? (
                  <button type="button" className="top-btn" onClick={props.onUseCloud}>Use AWS</button>
                ) : (
                  <button type="button" className="top-btn" onClick={props.onUseLocal}>Local demo</button>
                )}
                <button type="button" className="top-btn" onClick={props.onSignOut}>Sign out</button>
              </>
            ) : (
              <button type="button" className="top-btn gold" onClick={props.onSignIn}>Sign in</button>
            ))}
        </div>
      </header>

      {!P.event ? (
        <main id="main" className="landing-main">
          <WelcomeStep P={P} user={props.user} onStart={() => setStep('guests')} onSignIn={props.onSignIn} />
        </main>
      ) : (
        <>
          <nav className="stepper" aria-label="Planning steps">
            <ol>
              {STEPS.map((s, k) => {
                const state = s.key === step ? 'current' : done(s.key) ? 'done' : 'todo';
                return (
                  <li key={s.key} className={state}>
                    <button type="button" aria-current={s.key === step ? 'step' : undefined} onClick={() => setStep(s.key)} aria-label={`Step ${s.n}: ${s.label}${state === 'done' ? ' (done)' : ''}`}>
                      <span className="dot">{state === 'done' ? <Icon name="check" size={14} /> : s.n}</span>
                      <span className="label">{s.label}</span>
                    </button>
                    {k < STEPS.length - 1 && <span className="line" aria-hidden />}
                  </li>
                );
              })}
            </ol>
            <span className="stepper-mobile" aria-hidden>Step {idx + 1} of {STEPS.length} · {STEPS[idx].label}</span>
          </nav>
          {unsaved && (
            <div className="unsaved" role="status">
              <span><b>This wedding is not saved.</b> It will disappear if you refresh or close this tab.</span>
              <button
                type="button"
                className="secondary small"
                onClick={() => {
                  if (!keepOwnWeddings(true)) return P.toast('error', 'This browser would not save the wedding. Export your guest list before you close the tab.');
                  setKept(true);
                  P.toast('success', 'Saved in this browser. You can turn this off under Privacy on the home page.');
                }}
              >
                Keep it in this browser
              </button>
            </div>
          )}
          <main id="main" className="page">
            {step === 'guests' && <GuestsStep P={P} next={() => go(1)} />}
            {step === 'venue' && <VenueStep P={P} next={() => go(1)} back={() => go(-1)} />}
            {step === 'rules' && <RulesStep P={P} next={() => go(1)} back={() => go(-1)} useCloud={props.backend.mode === 'cloud'} />}
            {step === 'seating' && <SeatingStep P={P} next={() => go(1)} back={() => go(-1)} useCloud={props.backend.mode === 'cloud'} openVenue={() => setStep('venue')} />}
            {step === 'publish' && <PublishStep P={P} next={() => go(1)} back={() => go(-1)} />}
            {step === 'day' && <DayStep P={P} goPublish={() => setStep('publish')} back={() => go(-1)} />}
          </main>
        </>
      )}

      <div className="toasts" aria-live="polite">
        {P.toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`} role={t.kind === 'error' ? 'alert' : 'status'}>
            <Icon name={t.kind === 'error' ? 'alert' : t.kind === 'success' ? 'check' : 'info'} />
            <div>
              <span>{t.text}</span>
              {t.details && t.details.length > 0 && (
                <ul>
                  {t.details.slice(0, 5).map((d, k) => (
                    <li key={k}>{d}</li>
                  ))}
                </ul>
              )}
            </div>
            <button type="button" className="icon" aria-label="Dismiss" onClick={() => P.dismissToast(t.id)}>
              <Icon name="x" size={16} />
            </button>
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

