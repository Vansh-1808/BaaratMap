import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

/** Page header used by every step: title, one-line purpose, and the screen's primary action on the right. */
export function StepHeader({ title, sub, actions, id }: { title: string; sub?: ReactNode; actions?: ReactNode; id: string }) {
  return (
    <header className="step-head">
      <div className="step-head-text">
        <h1 id={id}>{title}</h1>
        {sub && <p className="step-sub">{sub}</p>}
      </div>
      {actions && <div className="step-actions">{actions}</div>}
    </header>
  );
}

/** Back / Continue at the end of each step, in the same place on every screen. */
export function StepFooter({ back, next, nextLabel, nextDisabled, hint }: { back?: () => void; next?: () => void; nextLabel?: string; nextDisabled?: boolean; hint?: ReactNode }) {
  return (
    <footer className="step-foot">
      {back ? (
        <button type="button" className="ghost" onClick={back}>
          <Icon name="chevronLeft" /> Back
        </button>
      ) : (
        <span />
      )}
      {hint && <span className="foot-hint">{hint}</span>}
      {next && (
        <button type="button" className="secondary" onClick={next} disabled={nextDisabled}>
          {nextLabel ?? 'Continue'} <Icon name="chevronRight" />
        </button>
      )}
    </footer>
  );
}

export function Stat({ icon, label, value, tone }: { icon?: IconName; label: string; value: ReactNode; tone?: 'ok' | 'warn' | 'bad' }) {
  return (
    <span className={`stat-chip ${tone ?? ''}`}>
      {icon && <Icon name={icon} size={16} />}
      <b>{value}</b> {label}
    </span>
  );
}

export function Section({ title, count, children, defaultOpen = true, tone }: { title: string; count?: number; children: ReactNode; defaultOpen?: boolean; tone?: 'bad' | 'warn' }) {
  return (
    <details className={`section ${tone ?? ''}`} open={defaultOpen}>
      <summary>
        <Icon name="chevronDown" className="chev" />
        <span>{title}</span>
        {count !== undefined && <span className="count">{count}</span>}
      </summary>
      <div className="section-body">{children}</div>
    </details>
  );
}
