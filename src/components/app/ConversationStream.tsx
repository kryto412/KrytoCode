import type { CSSProperties, ReactNode, RefObject } from 'react';
import { SegmentedControl } from 'glisse';
import Icon from '../Icon';
import { MODES } from '../../data';
import type { Mode, Thread } from '../../types';

type Props = {
  streamRef: RefObject<HTMLDivElement | null>;
  docked: boolean;
  forkedFrom?: Thread['forkedFrom'];
  onJumpToParent: (id: string) => void;
  showModePicker: boolean;
  mode: Mode;
  onMode: (mode: Mode) => void;
  /** Shown above an empty conversation. */
  heading?: string;
  hiddenCount: number;
  onShowEarlier: () => void;
  /** The messages, Compare view and working line. */
  children: ReactNode;
};

/** The scrolling conversation log, with the empty-state mode picker and heading. */
export default function ConversationStream({ streamRef, docked, forkedFrom, onJumpToParent, showModePicker, mode, onMode, heading, hiddenCount, onShowEarlier, children }: Props) {
  return (
    <div ref={streamRef} role="log" aria-label="Conversation" className="flex min-h-0 flex-[1_1_0] flex-col overflow-y-auto">
      <div className={`mx-auto flex w-full max-w-2xl flex-col gap-4 py-4 ${docked ? '' : 'mt-auto items-center'}`}>
        {forkedFrom && (
          <div className="flex items-center justify-center">
            <button
              type="button"
              onClick={() => onJumpToParent(forkedFrom.id)}
              title="Jump to parent thread"
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-sidebar px-3 py-1 text-xs text-muted hover:bg-raised hover:text-ink"
            >
              <Icon name="branch" size={12} />
              <span>Forked from {forkedFrom.title}</span>
            </button>
          </div>
        )}
        {showModePicker && (
          <SegmentedControl aria-label="Mode" className="self-center" style={{ '--lg-tab-width': '108px' } as CSSProperties} items={(Object.keys(MODES) as Mode[]).map((id) => ({ value: id, label: MODES[id].label }))} value={mode} onValueChange={(id) => onMode(id as Mode)} />
        )}
        {heading !== undefined && <h2 className="display silver-text mb-3 text-center text-[1.7rem] leading-snug text-balance">{heading}</h2>}
        {hiddenCount > 0 && (
          <button type="button" className="chip mx-auto text-xs" onClick={onShowEarlier}>
            Show earlier messages ({hiddenCount})
          </button>
        )}
        {children}
      </div>
    </div>
  );
}
