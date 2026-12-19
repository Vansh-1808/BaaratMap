import { useState } from 'react';
import type { Planner } from '../lib/usePlanner';
import { emptyEventArgs, sampleEventArgs } from '../lib/sample';
import { clearLocalData, persistOptIn } from '../lib/localRepo';
import { cloudConfigured } from '../lib/cloud';
import { Icon } from '../components/Icon';

export function WelcomeStep({ P, user, onStart, onSignIn }: { P: Planner; user: string | null; onStart: () => void; onSignIn: () => void }) {
  const [title, setTitle] = useState('');
  const [optIn, setOptIn] = useState(persistOptIn.get());
  const local = P.backend.mode === 'local';

  const startSample = async () => {
    const args = await sampleEventArgs().catch((e) => {
      P.toast('error', (e as Error).message);
      return null;
    });
    if (args && (await P.createEvent(args))) onStart();
  };

  return (
    <div className="welcome">
      <section className="welcome-hero">
        <span className="hero-mark" aria-hidden>
          <Icon name="diya" size={30} />
        </span>
        <h1>Seat every guest with care.</h1>
        <p className="lead">Plan seating for large winter weddings — warm spots for elders, verified access for wheelchair users, families together — and replan calmly when things change on the day.</p>
      </section>

      <section className="welcome-actions" aria-label="Get started">
        <form
          className="action-card"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await P.createEvent(emptyEventArgs(title))) onStart();
          }}
        >
          <span className="action-icon"><Icon name="plus" size={22} /></span>
          <h2>Create a wedding</h2>
          <p className="muted">Start empty and import your guest list.</p>
          <label className="sr-only" htmlFor="wedding-name">Wedding name</label>
          <input id="wedding-name" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Wedding name, e.g. Sharma–Verma" maxLength={120} />
          <button type="submit" className="primary">Create wedding</button>
        </form>

        <div className="action-card featured">
          <span className="action-icon"><Icon name="sparkle" size={22} /></span>
          <h2>Try a sample wedding</h2>
          <p className="muted">428 fictional guests, a winter lawn with six heaters — ready to explore in one click.</p>
          <button type="button" className="primary" onClick={startSample}>
            ✨ Try a sample wedding
          </button>
        </div>
      </section>

      {P.events.length > 0 && (
        <section className="welcome-list" aria-labelledby="h-your">
          <h2 id="h-your">Your weddings</h2>
          <ul className="event-list">
            {P.events.map((e) => (
              <li key={e.id}>
                <button
                  type="button"
                  className="event-open"
                  onClick={async () => {
                    await P.open(e.id);
                    onStart();
                  }}
                >
                  <span className="event-open-title">{e.title}</span>
                  <span className={`status-dot ${e.publishedVersionId ? 'live' : ''}`}>{e.publishedVersionId ? 'Published' : 'Draft'}</span>
                  {e.synthetic && <span className="tag-sample">Sample</span>}
                  <Icon name="chevronRight" />
                </button>
                <button type="button" className="icon danger" aria-label={`Delete ${e.title}`} onClick={() => confirm(`Delete “${e.title}” and all its versions and guest links?`) && P.deleteEvent(e.id)}>
                  <Icon name="trash" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <details className="welcome-privacy">
        <summary>
          <Icon name="shield" size={16} /> {local ? 'Privacy & data in this browser' : `Signed in as ${user}`}
        </summary>
        {local ? (
          <div className="privacy-body">
            <p>This demo runs entirely in your browser. Sample weddings are kept here; your own guest lists are not saved unless you allow it.</p>
            <label className="check">
              <input
                type="checkbox"
                checked={optIn}
                onChange={(e) => {
                  persistOptIn.set(e.target.checked);
                  setOptIn(e.target.checked);
                }}
              />
              Keep my own weddings in this browser
            </label>
            <div className="row">
              <button
                type="button"
                className="danger small"
                onClick={() => {
                  if (confirm('Delete all weddings stored in this browser?')) {
                    clearLocalData();
                    location.reload();
                  }
                }}
              >
                Clear local data
              </button>
              {cloudConfigured && !user && (
                <button type="button" className="link" onClick={onSignIn}>Sign in to keep weddings private in AWS</button>
              )}
            </div>
          </div>
        ) : (
          <p className="privacy-body">Weddings are stored in your AWS account and only visible to you. Deleting a wedding removes its versions and guest links.</p>
        )}
      </details>
    </div>
  );
}
