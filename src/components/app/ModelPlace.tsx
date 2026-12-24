import { cleanName } from '../../lib/brand';
import { PROVIDER_NAMES } from '../../lib/platform';
import { onThisComputer } from '../../lib/roles';
import type { Model } from '../../types';
import Icon from '../Icon';
import { tr } from '../../lib/i18n';

interface Props {
  model?: Model;
  loading: boolean;
  /** The local model that was in use is not running, and no other was chosen. */
  localMissing: boolean;
  /** In a chat a few words are enough; the home screen says it in full. */
  short: boolean;
  onSetUpModel: () => void;
  onChangeModel: () => void;
}

/** Where the model runs, said plainly, because it decides who sees the user's code. */
function placeOf(model: Model): { full: string; short: string } {
  if (onThisComputer(model)) return { full: tr('Runs on this computer. Free, and your code stays here.'), short: tr('On this computer') };
  if (model.provider === 'custom') return { full: tr('Your messages and code go to the server you set up.'), short: tr('Sent to your server') };
  const provider = PROVIDER_NAMES[model.provider];
  return { full: tr('Runs online: your messages and code are sent to {provider}.', { provider }), short: tr('Online: sent to {provider}', { provider }) };
}

/** Under the message box: where the model runs, or what is missing. */
export default function ModelPlace({ model, loading, localMissing, short, onSetUpModel, onChangeModel }: Props) {
  const ready = model && model.health?.status !== 'down';
  if (short) {
    if (!ready) return <span />;
    const place = placeOf(model);
    return (
      <button type="button" className="chip" title={place.full} onClick={onChangeModel}>
        <Icon name={onThisComputer(model) ? 'monitor' : 'globe'} size={14} /> <span className="truncate">{place.short}</span>
      </button>
    );
  }
  return (
    <section aria-label={tr('Get started')} className="flex min-h-7 min-w-0 flex-wrap items-center gap-x-2 gap-y-1 px-2 text-[.8125rem] text-muted">
      {ready && <Icon name={onThisComputer(model) ? 'monitor' : 'globe'} size={14} />}
      <span role="status" className="min-w-0">{ready ? placeOf(model).full : loading ? tr('Checking models…') : localMissing ? tr('Your local model is not running. Start it, or choose another model.') : model ? tr('{name} did not answer last time. Try again, or choose another model.', { name: cleanName(model.name) }) : tr('No model ready')}</span>
      {!ready && !loading && (
        <button type="button" className="btn" onClick={model || localMissing ? onChangeModel : onSetUpModel}>
          {model || localMissing ? tr('Choose a model') : tr('Set up a model')}
        </button>
      )}
    </section>
  );
}
