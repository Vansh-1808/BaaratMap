import { useEffect, useRef, useState } from 'react';
import type { Planner } from '../lib/usePlanner';
import { emptyEventArgs, sampleEventArgs } from '../lib/sample';
import { clearLocalData, persistOptIn } from '../lib/localRepo';
import { keepOwnWeddings } from '../lib/backend';
import { cloudConfigured } from '../lib/cloud';
import { Icon } from '../components/Icon';
import { HeroVenue } from '../landing/HeroVenue';
import { ArchFrame, FairyLights, Lantern, Petals, Rangoli, Toran } from '../landing/Decor';
import { AccessArt, ChairsArt, DramaArt, LastMinuteArt, TablesArt, WarmArt } from '../landing/FeatureArt';
import { ImpactRace } from '../landing/ImpactRace';
import { BENCH } from '../landing/benchmarks';
import { Counter, useReveal } from '../landing/motion';
import { celebrate } from '../landing/confetti';
import '../landing/landing.css';

const FEATURES = [
  {
    id: 'tables',
    title: 'Tables for the Feast',
    tag: 'Table Mode',
    text: 'Seat families around tables. Drag them into place, set how many each one seats, and see who sits where.',
    Art: TablesArt,
  },
  {
    id: 'chairs',
    title: 'Chairs for the Pheras',
    tag: 'Chair Mode',
    text: 'Set out numbered chairs facing the mandap. Families get touching chairs, and every guest gets a row and chair number.',
    Art: ChairsArt,
  },
  {
    id: 'warm',
    title: 'Keep Dadi Warm',
    tag: 'Winter-aware seating',
    text: 'Every seat gets a comfort estimate from heater reach and entrance draughts, so elders get the cosy seats and nobody shivers by the gate.',
    Art: WarmArt,
  },
  {
    id: 'access',
    title: 'A Seat for Everyone',
    tag: 'Accessibility first',
    text: 'Wheelchair users are only seated where someone has verified a step-free route and space, a mandatory rule the planner never bends.',
    Art: AccessArt,
  },
  {
    id: 'drama',
    title: 'No Family Drama',
    tag: 'Relationship rules',
    text: 'Type wishes the way families say them, even in Hinglish: “Ramesh uncle aur Suresh uncle ko alag tables pe bithana.” You approve each rule.',
    Art: DramaArt,
  },
  {
    id: 'last',
    title: 'Last-Minute? No Problem!',
    tag: 'Emergency replanning',
    text: 'Heater failed, aisle blocked, a family of five just arrived? Compare a minimum-disruption repair with a maximum-comfort one, then publish.',
    Art: LastMinuteArt,
  },
];

export function WelcomeStep({ P, user, onStart, onSignIn }: { P: Planner; user: string | null; onStart: () => void; onSignIn: () => void }) {
  const [title, setTitle] = useState('');
  const [planOpen, setPlanOpen] = useState(false);
  const [optIn, setOptIn] = useState(persistOptIn.get());
  const local = P.backend.mode === 'local';
  const root = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  useReveal(root);

  useEffect(() => {
    if (planOpen) nameRef.current?.focus();
  }, [planOpen]);

  const startSample = async (e: React.MouseEvent<HTMLButtonElement>) => {
    celebrate(e.currentTarget);
    const args = await sampleEventArgs().catch((err) => {
      P.toast('error', (err as Error).message);
      return null;
    });
    if (args && (await P.createEvent(args))) onStart();
  };

  const openPlan = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    setPlanOpen(true);
    window.setTimeout(() => nameRef.current?.focus(), 350);
  };

  return (
    <div className="landing" ref={root}>
      {/* ---------------- hero ---------------- */}
      <section className="hero" aria-labelledby="hero-title">
        <div className="hero-decor" aria-hidden="true">
          <Toran />
          <FairyLights className="fairy-top" />
          <Lantern className="lantern-a" />
          <Lantern className="lantern-b" hue="#e86a92" />
          <Rangoli className="rangoli-a" />
          <Petals />
        </div>
        <div className="hero-inner">
          <div className="hero-copy">
            <p className="eyebrow">
              <span className="eyebrow-dot" aria-hidden /> Seating planner for Indian winter weddings
            </p>
            <h1 id="hero-title" className="hero-title">
              <span className="ht-1">Big Shaadi.</span> <span className="ht-2">Happy Guests.</span> <span className="ht-3"><span className="ht-zero">Zero</span> Seating Chaos.</span>
            </h1>
            <p className="hero-sub">From keeping grandparents warm to handling last-minute RSVPs, make every seat feel special.</p>
            <div className="hero-ctas">
              <button type="button" className="cta cta-primary" aria-expanded={planOpen} aria-controls="plan-form" onClick={() => setPlanOpen((o) => !o)}>
                <Icon name="calendar" size={18} /> Plan Your Wedding
              </button>
              <button type="button" className="cta cta-secondary" onClick={startSample}>
                <span className="cta-spark" aria-hidden>✨</span> Try a Sample Wedding
              </button>
            </div>
            <form
              id="plan-form"
              className={`plan-form${planOpen ? ' open' : ''}`}
              hidden={!planOpen}
              onSubmit={async (e) => {
                e.preventDefault();
                celebrate(e.currentTarget.querySelector('button[type=submit]'));
                if (await P.createEvent(emptyEventArgs(title))) onStart();
              }}
            >
              <label htmlFor="wedding-name">What shall we call your wedding?</label>
              <div className="plan-row">
                <input ref={nameRef} id="wedding-name" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Sharma–Verma wedding" maxLength={120} autoComplete="off" />
                <button type="submit" className="cta cta-primary small">
                  Start planning <Icon name="arrowRight" size={16} />
                </button>
              </div>
              <p className="plan-hint">Starts with an empty guest list and a sample lawn layout. Import your guests next.{local && !optIn ? ' It is not saved until you choose to keep it in this browser.' : ''}</p>
            </form>
            <ul className="hero-proof" aria-label="Highlights">
              <li><Icon name="check" size={15} /> {BENCH.sampleGuests} guests seated, every test run valid</li>
              <li><Icon name="check" size={15} /> Round tables or rows of chairs</li>
              <li><Icon name="check" size={15} /> Runs in your browser, no sign-up needed</li>
            </ul>
          </div>
          <div className="hero-art">
            <ArchFrame />
            <HeroVenue />
          </div>
        </div>
      </section>

      {/* ---------------- saved weddings ---------------- */}
      {P.events.length > 0 && (
        <section id="your-weddings" className="lp-section lp-saved" aria-labelledby="h-your" data-reveal>
          <div className="lp-head">
            <h2 id="h-your">Welcome back</h2>
            <p>Pick up where you left off.</p>
          </div>
          <ul className="event-list">
            {P.events.map((e) => (
              <li key={e.id}>
                <button
                  type="button"
                  className="event-open"
                  onClick={async () => {
                    if (await P.open(e.id)) onStart();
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

      {/* ---------------- measured numbers ---------------- */}
      <section className="lp-stats" aria-label="Measured results" data-reveal>
        <div className="stat">
          <span className="stat-num"><Counter to={BENCH.sampleGuests} />/{BENCH.sampleGuests}</span>
          <span className="stat-lab">guests seated in the sample wedding, at tables and in chairs, in {BENCH.validRuns}/{BENCH.sampleRuns} runs</span>
        </div>
        <div className="stat">
          <span className="stat-num"><Counter to={BENCH.solveMedianMs} suffix=" ms" /></span>
          <span className="stat-lab">median time to seat all {BENCH.sampleGuests} at tables, {BENCH.chairMedianMs.toLocaleString('en')} ms in chairs</span>
        </div>
        <div className="stat">
          <span className="stat-num"><Counter to={BENCH.largestGuests} /></span>
          <span className="stat-lab">guests in our largest test, every plan complete and valid</span>
        </div>
        <div className="stat">
          <span className="stat-num"><Counter to={BENCH.emergency.retention} decimals={1} suffix="%" /></span>
          <span className="stat-lab">kept their seat in our blocked-aisle emergency test</span>
        </div>
        <p className="stat-note">Measured on synthetic weddings on one machine (docs/BENCHMARKS.md). Not AWS timings.</p>
      </section>

      {/* ---------------- capabilities ---------------- */}
      <section id="features" className="lp-section lp-features" aria-labelledby="h-features">
        <div className="lp-head" data-reveal>
          <p className="kicker">Made for big, loving, complicated families</p>
          <h2 id="h-features">Every seat, thoughtfully chosen</h2>
        </div>
        <div className="feat-grid">
          {FEATURES.map(({ id, title: t, tag, text, Art }, i) => (
            <article key={id} className={`feat feat-${id}`} data-reveal style={{ transitionDelay: `${i * 90}ms` }}>
              <div className="feat-art"><Art /></div>
              <div className="feat-copy">
                <span className="feat-tag">{tag}</span>
                <h3>{t}</h3>
                <p>{text}</p>
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* ---------------- impact ---------------- */}
      <section id="impact" className="impact-band" aria-labelledby="h-impact">
        <FairyLights className="fairy-band" count={30} sag={26} />
        <div className="impact-inner">
          <div className="lp-head light" data-reveal>
            <p className="kicker">Wedding-day emergency: an accessible aisle is blocked</p>
            <h2 id="h-impact">Same emergency. Far fewer guests disturbed.</h2>
          </div>
          <div data-reveal>
            <ImpactRace />
          </div>
        </div>
      </section>

      {/* ---------------- how it works ---------------- */}
      <section className="lp-section lp-how" aria-labelledby="h-how">
        <div className="lp-head" data-reveal>
          <h2 id="h-how">From guest list to wedding day in six guided steps</h2>
        </div>
        <ol className="how-steps">
          {[
            ['users', 'Guests', 'Import a spreadsheet and tag elders, kids and wheelchair users.'],
            ['venue', 'Venue', 'Place tables or rows of chairs, and heaters; see warm and draughty zones.'],
            ['rules', 'Rules', 'Type family wishes; approve each rule.'],
            ['seating', 'Seating', 'Get a plan checked by an independent validator.'],
            ['send', 'Publish', 'Share a private QR invite with each household.'],
            ['bolt', 'Wedding day', 'Repair the plan in seconds when things change.'],
          ].map(([icon, h, p], i) => (
            <li key={h} data-reveal style={{ transitionDelay: `${i * 70}ms` }}>
              <span className="how-icon"><Icon name={icon as 'users'} size={20} /></span>
              <span className="how-n">{i + 1}</span>
              <h3>{h}</h3>
              <p>{p}</p>
            </li>
          ))}
        </ol>
        <div className="lp-final" data-reveal>
          <p>Ready when the baraat is.</p>
          <button type="button" className="cta cta-primary" onClick={openPlan}>
            Start planning your wedding <Icon name="arrowRight" size={16} />
          </button>
        </div>
      </section>

      {/* ---------------- privacy ---------------- */}
      <footer className="lp-foot">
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
                    if (!keepOwnWeddings(e.target.checked)) P.toast('error', 'This browser would not save the setting.');
                    setOptIn(persistOptIn.get());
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
        <p className="lp-small">All names in the sample wedding are fictional.</p>
      </footer>
    </div>
  );
}
