import type { ReactNode } from 'react';
import type { Step } from '../lib/steps';
import Icon, { type IconName } from './Icon';
import { tr } from '../lib/i18n';

/** One row in the timeline of a reply. `turn` marks the step that waits for the user. */
export function StepRow({ icon, title, detail, bad, turn, children }: { icon: IconName; title: ReactNode; detail?: string; bad?: boolean; turn?: boolean; children?: ReactNode }) {
  return (
    <li className="step">
      <span aria-hidden="true" className={`step-icon ${turn ? 'bg-turn text-turn-ink' : bad ? 'bg-surface text-bad' : 'bg-surface text-muted'}`}>
        <Icon name={icon} size={15} />
      </span>
      <div className="min-w-0">
        <p className="leading-[1.875rem] font-semibold break-words">{title}</p>
        {detail && <p className="text-sm break-words text-muted">{detail}</p>}
        {children}
      </div>
    </li>
  );
}

export default function StepList({ steps }: { steps: Step[] }) {
  return (
    <ol className="steps">
      {steps.map((step, i) => (
        <StepRow key={i} icon={step.icon} title={step.title} detail={step.detail} bad={step.bad}>
          {step.more && (
            <details className="text-sm text-muted">
              <summary>{tr('Show more')}</summary>
              <p className="pt-1 break-words whitespace-pre-wrap">{step.more}</p>
            </details>
          )}
        </StepRow>
      ))}
    </ol>
  );
}
