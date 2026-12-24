import type { ReactNode, RefObject } from 'react';
import Icon from '../Icon';
import Logo from '../Logo';
import type { Thread } from '../../types';
import { tr } from '../../lib/i18n';

type Props = {
  streamRef: RefObject<HTMLDivElement | null>;
  docked: boolean;
  forkedFrom?: Thread['forkedFrom'];
  onJumpToParent: (id: string) => void;
  /** Shown above an empty conversation. */
  heading?: ReactNode;
  hiddenCount: number;
  onShowEarlier: () => void;
  /** The messages, Compare view and working line. */
  children: ReactNode;
};

/** The scrolling conversation log, with the heading of an empty one. */
export default function ConversationStream({ streamRef, docked, forkedFrom, onJumpToParent, heading, hiddenCount, onShowEarlier, children }: Props) {
  return (
    <div ref={streamRef} role="log" aria-label={tr('Conversation')} className={docked ? 'flex min-h-0 flex-[1_1_0] flex-col overflow-y-auto' : 'shrink-0'}>
      <div className={`mx-auto flex w-full flex-col ${docked ? 'max-w-[45rem] gap-3.5 pt-4 pb-5' : 'max-w-[45rem]'}`}>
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
        {heading !== undefined && (
          <div className="grid justify-items-center gap-4 pb-6">
            <Logo size={36} />
            <h1 className="max-w-full text-center text-[1.75rem] leading-[1.25] font-semibold tracking-[-.012em] text-balance break-words">{heading}</h1>
          </div>
        )}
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
