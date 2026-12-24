import { cleanName } from '../../lib/brand';
import { PROVIDER_NAMES } from '../../lib/platform';
import { onThisComputer } from '../../lib/roles';
import type { Model } from '../../types';
import { tr } from '../../lib/i18n';

interface Props {
  model?: Model;
  loading: boolean;
  /** The local model that was in use is not running, and no other was chosen. */
  localMissing: boolean;
  onSetUpModel: () => void;
  onChangeModel: () => void;
  /** Nothing has been done yet, so the practice shop is offered. */
  firstStart: boolean;
  opening: 'sample' | 'folder' | null;
  /** The practice shop is the open project. */
  sampleOpen: boolean;
  onSample?: () => void;
  onOpenFolder?: () => void;
}

/** Where the model runs, said plainly, because it decides who sees the user's code. */
function modelLine(model: Model): string {
  if (onThisComputer(model)) return tr('Runs on this computer. Free, and your code stays here.');
  if (model.provider === 'custom') return tr('Your messages and code go to the server you set up.');
  return tr('Runs online: your messages and code are sent to {provider}.', { provider: PROVIDER_NAMES[model.provider] });
}

/** Under the message box on the home screen: where the model runs and, the first time, something to try. */
export default function HomePanel({ model, loading, localMissing, onSetUpModel, onChangeModel, firstStart, opening, sampleOpen, onSample, onOpenFolder }: Props) {
  const ready = model && model.health?.status !== 'down';
  return (
    <div className={`mx-auto w-full shrink-0 ${firstStart ? 'max-w-[40rem]' : 'max-w-[47.5rem] pb-3'}`}>
      <section aria-label={tr('Get started')} className="flex min-h-7 flex-wrap items-center gap-x-2 gap-y-1 px-0.5 text-[.78125rem] text-muted">
        <span role="status">{ready ? modelLine(model) : loading ? tr('Checking models…') : localMissing ? tr('Your local model is not running. Start it, or choose another model.') : model ? tr('{name} did not answer last time. Try again, or choose another model.', { name: cleanName(model.name) }) : tr('No model ready')}</span>
        {!ready && !loading && (
          <button type="button" className="btn" onClick={model || localMissing ? onChangeModel : onSetUpModel}>
            {model || localMissing ? tr('Choose a model') : tr('Set up a model')}
          </button>
        )}
      </section>

      {firstStart && (onSample || onOpenFolder) && (
        <section aria-labelledby="first-steps" className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-[.625rem] border border-line p-3.5">
          <div className="min-w-64 flex-1">
            <h2 id="first-steps" className="font-semibold">{sampleOpen ? tr('This is your practice shop') : tr('Try it on a small shop first')}</h2>
            <p className="mt-0.5 text-sm text-mid">
              {sampleOpen
                ? tr('Its total stays the same when a quantity changes. Press Send, watch the AI fix it, and decide whether to keep the change.')
                : tr('Its cart adds up wrong. Watch the AI fix it, then decide whether to keep the change.')}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {onOpenFolder && (
              <button type="button" className="btn" disabled={opening !== null} onClick={onOpenFolder}>
                {opening === 'folder' ? tr('Opening folder…') : tr('Open a folder')}
              </button>
            )}
            {onSample && (
              <button type="button" className={`btn ${sampleOpen ? '' : 'bg-accent text-accent-ink hover:not-disabled:bg-accent hover:not-disabled:opacity-90'}`} disabled={opening !== null} onClick={onSample}>
                {opening === 'sample' ? tr('Opening sample…') : sampleOpen ? tr('Get a fresh copy') : tr('Open the sample')}
              </button>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
