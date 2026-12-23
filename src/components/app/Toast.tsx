import type { ToastState } from '../../hooks/useToast';
import { tr } from '../../lib/i18n';

/** The status pill in the header, with an optional action and Undo. */
export default function Toast({ toast, onDone }: { toast: ToastState; onDone: () => void }) {
  return (
    <div role="status" aria-live="polite" className="animate-pop ml-auto flex items-center gap-2 rounded-lg border border-line-strong bg-surface px-3 py-1 text-xs text-ink shadow-lg">
      <span>{toast.text}</span>
      {toast.action && (
        <button
          type="button"
          onClick={() => {
            toast.action?.run();
            onDone();
          }}
          className="font-medium text-ink underline underline-offset-2 hover:opacity-80"
        >
          {toast.action.label}
        </button>
      )}
      {toast.undo && (
        <button
          type="button"
          onClick={() => {
            toast.undo?.();
            onDone();
          }}
          className="font-medium text-ink underline underline-offset-2 hover:opacity-80"
        >
          {tr('Undo')}
        </button>
      )}
    </div>
  );
}
