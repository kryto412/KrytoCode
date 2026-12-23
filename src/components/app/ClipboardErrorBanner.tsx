import Icon from '../Icon';
import { tr } from '../../lib/i18n';

/** Offers to debug an error message found on the clipboard. */
export default function ClipboardErrorBanner({ onDebug, onDismiss }: { onDebug: () => void; onDismiss: () => void }) {
  return (
    <div className="animate-pop mb-2 flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-surface/90 px-3 py-1.5 text-xs">
      <button type="button" onClick={onDebug} className="text-left font-medium text-ink hover:underline">
        {tr('Debug copied error?')}
      </button>
      <button type="button" aria-label={tr('Dismiss clipboard error')} onClick={onDismiss} className="icon-btn size-6">
        <Icon name="close" size={12} />
      </button>
    </div>
  );
}
