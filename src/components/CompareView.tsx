import { useEffect, useRef, useState } from 'react';
import { brandOf, cleanName } from '../lib/brand';
import { PROVIDER_NAMES } from '../lib/platform';
import { BrandMark } from './Brand';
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

/** Two lanes, one per model: each mark runs toward the flag as its reply grows, and the first to finish wins. */
function Race({ left, right }: { left: CompareSlot; right: CompareSlot }) {
  const start = useRef(Date.now());
  const [finish, setFinish] = useState<{ left?: number; right?: number }>({});
  // A fresh run (both sides empty again) restarts the clock.
  const fresh = !left.text && !right.text && !left.done && !right.done;
  useEffect(() => {
    if (fresh) {
      start.current = Date.now();
      setFinish({});
    }
  }, [fresh]);
  useEffect(() => {
    if (left.done && finish.left === undefined) setFinish((f) => ({ ...f, left: Date.now() - start.current }));
    if (right.done && finish.right === undefined) setFinish((f) => ({ ...f, right: Date.now() - start.current }));
  }, [left.done, right.done, finish.left, finish.right]);

  const longest = Math.max(left.text.length, right.text.length, 400);
  const lane = (slot: CompareSlot, side: 'left' | 'right') => {
    const brand = brandOf(slot.model.provider, slot.model.modelId);
    const at = slot.done ? 100 : Math.min(92, Math.round((slot.text.length / longest) * 92));
    const time = finish[side];
    const other = finish[side === 'left' ? 'right' : 'left'];
    const won = time !== undefined && !slot.error && (other === undefined || time <= other);
    return (
      <div className={`race-lane brand-${brand.id}`} data-won={won} data-error={Boolean(slot.error)}>
        <span className="race-name">{cleanName(slot.model.name)}</span>
        <span className="race-track">
          <span className="race-trail" style={{ width: `${at}%` }} />
          <span className="race-runner" style={{ left: `${at}%` }}>
            <BrandMark brand={brand.mark} size={14} />
          </span>
        </span>
        <span className="race-time">{slot.error ? 'out' : time !== undefined ? `${(time / 1000).toFixed(1)}s${won ? ' 🏁' : ''}` : '…'}</span>
      </div>
    );
  };
  return (
    <div className="race" aria-hidden="true">
      {lane(left, 'left')}
      {lane(right, 'right')}
    </div>
  );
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
      <Race left={left} right={right} />
      <div className="grid gap-3 md:grid-cols-2">
        {renderCard(left, 'left')}
        {renderCard(right, 'right')}
      </div>
    </section>
  );
}
