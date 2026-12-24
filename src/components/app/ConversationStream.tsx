import type { ReactNode, RefObject } from 'react';
import Icon from '../Icon';
import type { Thread } from '../../types';
import { tr } from '../../lib/i18n';

type Props = {
  streamRef: RefObject<HTMLDivElement | null>;
  docked: boolean;
  forkedFrom?: Thread['forkedFrom'];
  onJumpToParent: (id: string) => void;
  /** Shown above an empty conversation. */
  heading?: string;
  hiddenCount: number;
  onShowEarlier: () => void;
  /** The messages, Compare view and working line. */
  children: ReactNode;
};

/** The scrolling conversation log, with the heading of an empty one. */
export default function ConversationStream({ streamRef, docked, forkedFrom, onJumpToParent, heading, hiddenCount, onShowEarlier, children }: Props) {
  return (
    <div ref={streamRef} role="log" aria-label={tr('Conversation')} className={docked ? 'flex min-h-0 flex-[1_1_0] flex-col overflow-y-auto' : 'shrink-0'}>
      <div className={`mx-auto flex w-full flex-col ${docked ? 'max-w-[47.5rem] gap-4 pt-6 pb-4' : 'max-w-[40rem]'}`}>
        {forkedFrom && (
          <div className="flex items-center justify-center">
            <button
              type="button"
              onClick={() => onJumpToParent(forkedFrom.id)}
              title={tr('Jump to parent thread')}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-sidebar px-3 py-1 text-xs text-muted hover:bg-raised hover:text-ink"
            >
              <Icon name="branch" size={12} />
              <span>{tr('Forked from {title}', { title: forkedFrom.title })}</span>
            </button>
          </div>
        )}
        {heading !== undefined && <h1 className="pb-3.5 text-[1.375rem] leading-[1.3] font-semibold text-balance">{heading}</h1>}
        {hiddenCount > 0 && (
          <button type="button" className="chip mx-auto text-xs" onClick={onShowEarlier}>
            {tr('Show earlier messages ({hiddenCount})', { hiddenCount })}
          </button>
        )}
        {children}
      </div>
    </div>
  );
}
