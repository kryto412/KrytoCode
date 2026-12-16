import type { Model } from '../../types';
import Icon from '../Icon';

interface Props {
  model?: Model;
  loading: boolean;
  opening: 'sample' | 'folder' | null;
  onSample?: () => void;
  onOpenFolder?: () => void;
  onSetUpModel: () => void;
}

export default function WelcomeActions({ model, loading, opening, onSample, onOpenFolder, onSetUpModel }: Props) {
  const ready = model && model.health?.status !== 'down';
  const local = model?.tier === 'local';
  const custom = model?.provider === 'custom';
  const status = ready
    ? local ? 'Local model' : custom ? 'Custom model endpoint' : 'Cloud model'
    : loading ? 'Checking models…' : 'No model ready';

  return (
    <section aria-label="Get started" className="mx-auto grid w-full max-w-md gap-3">
      {(onSample || onOpenFolder) && (
        <div className="flex flex-wrap justify-center gap-2">
          {onSample && (
            <button type="button" className="btn bg-accent px-4 text-accent-ink" disabled={opening !== null} onClick={onSample}>
              <Icon name="bolt" size={16} />
              {opening === 'sample' ? 'Opening sample…' : 'Try the sample'}
            </button>
          )}
          {onOpenFolder && (
            <button type="button" className="btn border border-line bg-surface px-4" disabled={opening !== null} onClick={onOpenFolder}>
              <Icon name="folder" size={16} />
              {opening === 'folder' ? 'Opening folder…' : 'Open a folder'}
            </button>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs">
        <span role="status" className="inline-flex items-center gap-1.5 text-muted">
          <Icon name={ready && !local ? 'globe' : 'monitor'} size={14} />
          {status}
          {ready && (
            <span className="text-ink">
              {local ? '· Runs on this computer' : custom ? '· Uses your configured server' : '· Sends requests to the provider'}
            </span>
          )}
        </span>
        {!ready && (
          <button type="button" className="btn border border-line bg-raised text-xs" onClick={onSetUpModel}>
            Set up a model
          </button>
        )}
      </div>
    </section>
  );
}
