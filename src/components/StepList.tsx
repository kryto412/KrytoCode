import type { ReactNode } from 'react';
import type { Step } from '../lib/steps';
import type { StarState } from '../lib/tiles';
import { Star } from './Tile';
import { tr } from '../lib/i18n';

/** What a step's star shows: something was changed or checked, it went wrong, or it only looked. */
const starOf = (step: Step): StarState => (step.bad ? 'bad' : step.icon === 'pencil' || step.icon === 'check' ? 'kept' : 'quiet');

/** One row in the timeline of a reply. */
export function StepRow({ star, title, detail, children }: { star: StarState; title: ReactNode; detail?: string; children?: ReactNode }) {
  return (
    <li className="step">
      <span className="step-star">
        <Star state={star} size={26} />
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
        <StepRow key={i} star={starOf(step)} title={step.title} detail={step.detail}>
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
