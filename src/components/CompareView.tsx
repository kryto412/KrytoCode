import { PROVIDER_NAMES } from '../lib/platform';
import type { Model } from '../types';
import { Reply } from './Message';

export interface CompareSlot {
  model: Model;
  text: string;
  done: boolean;
  error?: string;
}

interface Props {
  left: CompareSlot;
  right: CompareSlot;
  onKeep: (side: 'left' | 'right') => void;
  onDiscard: () => void;
}

export default function CompareView({ left, right, onKeep, onDiscard }: Props) {
  const renderCard = (slot: CompareSlot, side: 'left' | 'right') => (
    <div className="animate-pop flex min-w-0 flex-col rounded-2xl border border-line-strong bg-surface p-3.5">
      <header className="mb-2 flex items-center justify-between gap-2 border-b border-[var(--border)] pb-2">
        <div className="min-w-0">
          <p className="truncate text-xs font-medium text-ink">{slot.model.name}</p>
          <p className="text-[11px] text-muted">{PROVIDER_NAMES[slot.model.provider]}</p>
        </div>
        <span className={`shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium ${slot.error ? 'bg-bad/15 text-bad' : slot.done ? 'bg-good/15 text-good' : 'bg-raised text-muted'}`}>
          {slot.error ? 'Error' : slot.done ? 'Done' : 'Streaming…'}
        </span>
      </header>

      <div className="max-h-80 min-h-24 flex-1 overflow-y-auto text-sm leading-relaxed break-words">
        {slot.error && !slot.text ? (
          <p className="whitespace-pre-wrap text-bad">{slot.error}</p>
        ) : slot.text ? (
          <Reply text={slot.text} />
        ) : (
          <p className="text-muted">Waiting for response…</p>
        )}
      </div>

      <footer className="mt-3 flex items-center justify-end gap-2 border-t border-[var(--border)] pt-2.5">
        <button
          type="button"
          className="btn bg-raised text-xs"
          disabled={!slot.text && !slot.error}
          onClick={() => onKeep(side)}
        >
          Keep this reply
        </button>
      </footer>
    </div>
  );

  return (
    <section aria-label="Split Model Compare" className="grid gap-2">
      <div className="flex items-center justify-between px-1 text-xs text-muted">
        <span>Side-by-side comparison — pick one reply to keep in history</span>
        <button type="button" className="chip text-xs" onClick={onDiscard}>
          Dismiss
        </button>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {renderCard(left, 'left')}
        {renderCard(right, 'right')}
      </div>
    </section>
  );
}
