import type { ReactNode } from 'react';
import { stepsSummary, type Step } from '../lib/steps';
import type { State } from '../lib/status';
import Icon from './Icon';
import StateMark from './StateMark';
import { tr } from '../lib/i18n';

/** File names stand out in a step, because they say where to look. */
const withFiles = (title: string) =>
  title.split(/([\w./\\-]*\w\.[a-z]\w{0,5}\b)/i).map((part, i) => (i % 2 ? <span key={i} className="font-medium text-ink">{part}</span> : part));

/** One step of a reply, in one line. */
export function StepRow({ state, title, detail, children }: { state: State; title: string; detail?: string; children?: ReactNode }) {
  return (
    <li className="step">
      <StateMark state={state} />
      <div className="min-w-0">
        <p className="leading-7 break-words">{withFiles(title)}</p>
        {detail && <p className="pb-1 text-sm break-words text-muted">{detail}</p>}
        {children}
      </div>
    </li>
  );
}

/** One step is shown as it is. Several fold into one line, which opens. */
export default function StepList({ steps }: { steps: Step[] }) {
  const list = (
    <ol className="steps">
      {steps.map((step, i) => (
        <StepRow key={i} state={step.bad ? 'bad' : 'kept'} title={step.title} detail={step.detail}>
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
  if (steps.length < 2) return list;
  return (
    <details className="fold">
      <summary>
        <Icon name="chevronRight" size={12} /> <span className="min-w-0">{stepsSummary(steps)}</span>
      </summary>
      {list}
    </details>
  );
}
