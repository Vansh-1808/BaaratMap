import { useState } from 'react';
import type { Planner } from '../lib/usePlanner';
import { emptyEventArgs, sampleEventArgs } from '../lib/sample';
import { clearLocalData, persistOptIn } from '../lib/localRepo';
import { cloudConfigured } from '../lib/cloud';

export function WelcomeStep({ P, user, onStart, onSignIn }: { P: Planner; user: string | null; onStart: () => void; onSignIn: () => void }) {
  const [title, setTitle] = useState('');
  const [optIn, setOptIn] = useState(persistOptIn.get());
  const local = P.backend.mode === 'local';
  return (
    <div className="welcome">
      <section className="hero">
        <h1>Every guest deserves a seat that feels like it was chosen for them.</h1>
        <p className="lead">
          Seat 400+ guests at a winter wedding: grandparents near heaters, wheelchair users at verified accessible tables, families together, feuding uncles apart. When things change on the day, replan without reshuffling everyone.
        </p>
        <div className="hero-actions">
          <button
            type="button"
            className="primary big"
            onClick={async () => {
              const args = await sampleEventArgs().catch((e) => {
                P.toast('error', (e as Error).message);
                return null;
              });
              if (args && (await P.createEvent(args))) onStart();
            }}
          >
            ✨ Try a sample wedding
          </button>
          <span className="muted small">428 fictional guests · 44 tables · 6 heaters — nothing to type</span>
        </div>
      </section>

      <section className="cards3">
        <div className="card">
          <h2>Start a new event</h2>
          <label>
            Wedding name
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Sharma–Verma wedding" maxLength={120} />
          </label>
          <button
            type="button"
            onClick={async () => {
              if (await P.createEvent(emptyEventArgs(title))) onStart();
            }}
          >
            Create event
          </button>
          <p className="muted small">You can import a CSV guest list in the next step.</p>
        </div>

        <div className="card">
          <h2>Your events</h2>
          {P.events.length === 0 && <p className="muted">No events yet.</p>}
          <ul className="event-list">
            {P.events.map((e) => (
              <li key={e.id}>
                <button
                  type="button"
                  className="link"
                  onClick={async () => {
                    await P.open(e.id);
                    onStart();
                  }}
                >
                  {e.title}
                </button>
                <span className="muted small">
                  {e.synthetic ? 'fictional · ' : ''}
                  {e.publishedVersionId ? 'published' : 'draft'}
                </span>
                <button type="button" className="icon danger" aria-label={`Delete ${e.title}`} onClick={() => confirm(`Delete “${e.title}” and all its versions and guest links?`) && P.deleteEvent(e.id)}>
                  🗑
                </button>
              </li>
            ))}
          </ul>
        </div>

        <div className="card">
          <h2>{local ? 'Local demo mode' : 'Signed in'}</h2>
          {local ? (
            <>
              <p className="small">Everything runs in this browser. Fictional sample events are kept here; real guest data is <b>not</b> stored unless you allow it below.</p>
              <label className="check">
                <input
                  type="checkbox"
                  checked={optIn}
                  onChange={(e) => {
                    persistOptIn.set(e.target.checked);
                    setOptIn(e.target.checked);
                  }}
                />
                Keep my own (non-sample) events in this browser
              </label>
              <button
                type="button"
                className="danger"
                onClick={() => {
                  if (confirm('Delete all events stored in this browser?')) {
                    clearLocalData();
                    location.reload();
                  }
                }}
              >
                Clear local data
              </button>
              {cloudConfigured && !user && (
                <p className="small">
                  <button type="button" className="link" onClick={onSignIn}>Sign in</button> to keep events private in your AWS account.
                </p>
              )}
            </>
          ) : (
            <p className="small">Events are stored in DynamoDB and only visible to your account ({user}). Delete an event to remove its versions and guest links.</p>
          )}
        </div>
      </section>
    </div>
  );
}
