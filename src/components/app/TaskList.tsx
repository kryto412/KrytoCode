import type { Outcome } from '../../lib/reply';
import { dayText } from '../../lib/schedule';
import type { State } from '../../lib/status';
import type { Thread } from '../../types';
import StateMark from '../StateMark';
import { tr } from '../../lib/i18n';

export type TaskRow = Outcome & { thread: Thread; project: string; state: State; at?: number };

interface Props {
  tasks: TaskRow[];
  onOpen: (thread: Thread) => void;
  onReview: (thread: Thread, review: NonNullable<Outcome['review']>) => void;
}

/** The home screen of someone with work under way: what waits for them, then the rest. */
export default function TaskList({ tasks, onOpen, onReview }: Props) {
  const groups = [
    { id: 'waiting', title: tr('Waiting for you'), rows: tasks.filter((t) => t.state === 'turn') },
    { id: 'recent', title: tr('Recent'), rows: tasks.filter((t) => t.state !== 'turn') },
  ];
  return (
    <div className="@container min-h-0 flex-1 overflow-y-auto pb-6">
      <div className="mx-auto w-full max-w-[60rem]">
        {groups.map(({ id, title, rows }) => rows.length > 0 && (
          <section key={id} aria-labelledby={`tasks-${id}`} className="pt-5">
            <h2 id={`tasks-${id}`} className="px-3 pb-1.5 text-sm font-semibold text-mid">{title}</h2>
            <ul className="grid gap-px">
              {rows.map(({ thread, project, text, review, state, at }) => (
                <li
                  key={thread.id}
                  className={`relative grid grid-cols-[1rem_minmax(0,1fr)_auto] items-center gap-3 rounded-[.4375rem] px-3 text-sm text-mid @2xl:grid-cols-[1rem_minmax(0,1fr)_minmax(0,9rem)_minmax(0,14rem)_6rem] ${
                    state === 'turn' ? 'min-h-[3.375rem] bg-surface hover:bg-raised' : 'min-h-[2.625rem] hover:bg-surface'
                  }`}
                >
                  <span className="grid place-items-center"><StateMark state={state} /></span>
                  {/* The whole row opens the task; the button above it opens the review. */}
                  <button type="button" aria-label={tr('Open: {title}', { title: thread.title })} className="truncate text-left text-[.875rem] font-medium text-ink after:absolute after:inset-0" onClick={() => onOpen(thread)}>
                    {thread.title}
                  </button>
                  <span className="hidden truncate @2xl:block">{project}</span>
                  <span className="hidden truncate @2xl:block" title={text}>{state === 'working' ? tr('Working on it now') : state === 'turn' && !review ? tr('Waiting for your answer') : text}</span>
                  <span className="justify-self-end whitespace-nowrap">
                    {state === 'turn' ? (
                      <button
                        type="button"
                        aria-label={review ? tr('Review change: {title}', { title: thread.title }) : tr('Answer: {title}', { title: thread.title })}
                        className="btn relative z-10 bg-turn text-turn-ink hover:not-disabled:bg-turn hover:not-disabled:opacity-90"
                        onClick={() => (review ? onReview(thread, review) : onOpen(thread))}
                      >
                        {review ? tr('Review') : tr('Answer')}
                      </button>
                    ) : (
                      at && dayText(at)
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
