import { cleanName } from '../../lib/brand';
import { PROVIDER_NAMES } from '../../lib/platform';
import type { Outcome } from '../../lib/reply';
import { onThisComputer } from '../../lib/roles';
import type { StarState } from '../../lib/tiles';
import type { Model, Thread } from '../../types';
import Icon from '../Icon';
import { Star } from '../Tile';
import { tr } from '../../lib/i18n';

interface Props {
  /** The conversation has started, so this part folds away. */
  docked: boolean;
  model?: Model;
  loading: boolean;
  /** The local model that was in use is not running, and no other was chosen. */
  localMissing: boolean;
  opening: 'sample' | 'folder' | null;
  /** The practice shop is the open project. */
  sampleOpen: boolean;
  onSample?: () => void;
  onOpenFolder?: () => void;
  onSetUpModel: () => void;
  onChangeModel: () => void;
  tasks: (Outcome & { thread: Thread; project: string })[];
  workingId?: string;
  /** What the star beside a task shows. */
  starOf: (thread: Thread) => { state: StarState; seed: number };
  onOpen: (thread: Thread) => void;
  onReview: (thread: Thread, review: NonNullable<Outcome['review']>) => void;
}

/** Where the model runs, said plainly, because it decides who sees the user's code. */
function modelLine(model: Model): string {
  const name = cleanName(model.name);
  if (onThisComputer(model)) return tr('{name} is ready. It runs on this computer, so it is free and your code stays here.', { name });
  if (model.provider === 'custom') return tr('{name} is ready. Your messages and code go to the server you set up.', { name });
  return tr('{name} is ready. It runs online: your messages and code are sent to {provider}.', { name, provider: PROVIDER_NAMES[model.provider] });
}

/** Under the message box on the home screen: the model in use and the work to go back to. */
export default function HomePanel({ docked, model, loading, localMissing, opening, sampleOpen, onSample, onOpenFolder, onSetUpModel, onChangeModel, tasks, workingId, starOf, onOpen, onReview }: Props) {
  const ready = model && model.health?.status !== 'down';
  return (
    <div inert={docked} className={`min-h-0 basis-0 overflow-y-auto transition-[flex-grow,opacity] duration-[180ms] ease-out ${docked ? 'grow-0 opacity-0' : 'grow opacity-100'}`}>
      <div className="mx-auto w-full max-w-[47.5rem] pb-8">
        <section aria-label={tr('Get started')} className="flex items-start gap-2 px-1 text-sm text-muted">
          <span className="mt-[3px]"><Icon name={ready && model.tier !== 'local' ? 'globe' : 'monitor'} size={15} /></span>
          <div className="min-w-0">
          <span role="status">{ready ? modelLine(model) : loading ? tr('Checking models…') : localMissing ? tr('Your local model is not running. Start it, or choose another model.') : model ? tr('{name} did not answer last time. Try again, or choose another model.', { name: cleanName(model.name) }) : tr('No model ready')}</span>{' '}
          {model || (localMissing && !loading) ? (
            <button type="button" className="ml-1 text-mid underline underline-offset-[3px] hover:text-ink" onClick={onChangeModel}>
              {model ? tr('Change model') : tr('Choose a model')}
            </button>
          ) : (
            <button type="button" className="btn ml-1" onClick={onSetUpModel}>
              {tr('Set up a model')}
            </button>
          )}
          </div>
        </section>

        {tasks.length > 0 ? (
          <section aria-labelledby="pick-up" className="mt-9">
            <h2 id="pick-up" className="sr-only">
              {tr('Pick up where you stopped')}
            </h2>
            <ul>
              {tasks.map(({ thread, project, text, review }) => (
                <li key={thread.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-4 border-t border-line px-1 py-4">
                  <Star {...starOf(thread)} size={34} />
                  <span className="min-w-0">
                    <span className="block truncate text-[1.0625rem] font-semibold">{thread.title}</span>
                    <span className="line-clamp-2 text-muted">{project}. {thread.id === workingId ? tr('Working on it now') : text}</span>
                  </span>
                  {review && thread.id !== workingId ? (
                    <button type="button" aria-label={tr('Review change: {title}', { title: thread.title })} className="btn border-transparent bg-turn font-semibold text-turn-ink hover:not-disabled:bg-turn hover:not-disabled:opacity-90" onClick={() => onReview(thread, review)}>
                      {tr('Review change')}
                    </button>
                  ) : (
                    <button type="button" aria-label={tr('Open: {title}', { title: thread.title })} className="btn" onClick={() => onOpen(thread)}>
                      {tr('Open')}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ) : (
          (onSample || onOpenFolder) && (
            <section aria-labelledby="first-steps" className="mt-11 border-t border-line px-1 pt-5">
              <h2 id="first-steps" className="text-[1.0625rem] font-semibold">
                {sampleOpen ? tr('This is your practice shop') : tr('New here? Fix a small shop first')}
              </h2>
              <p className="mt-1 max-w-[58ch] text-mid">
                {sampleOpen
                  ? tr('Its total stays the same when a quantity changes. Press Send, watch the AI fix it, and decide whether to keep the change.')
                  : tr('The sample is a cart that adds up wrong. You get your own copy, watch the AI fix it, and decide whether to keep the change.')}
              </p>
              <div className="mt-3.5 flex flex-wrap gap-2">
                {onSample && (
                  <button type="button" className={`btn ${sampleOpen ? '' : 'border-transparent bg-accent font-semibold text-accent-ink hover:not-disabled:bg-accent hover:not-disabled:opacity-90'}`} disabled={opening !== null} onClick={onSample}>
                    {opening === 'sample' ? tr('Opening sample…') : sampleOpen ? tr('Get a fresh copy') : tr('Try the sample')}
                  </button>
                )}
                {onOpenFolder && (
                  <button type="button" className="btn" disabled={opening !== null} onClick={onOpenFolder}>
                    {opening === 'folder' ? tr('Opening folder…') : tr('Open a folder')}
                  </button>
                )}
              </div>
            </section>
          )
        )}
      </div>
    </div>
  );
}
