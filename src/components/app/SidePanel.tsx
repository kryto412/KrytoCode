import type { ReactNode } from 'react';
import type { FileCount } from '../../types';
import Icon from '../Icon';
import PlusMinus from '../PlusMinus';
import { tr } from '../../lib/i18n';

export type PanelTab = 'changes' | 'preview';

interface Props {
  tab: PanelTab;
  /** Lines changed by the reply under Changes. */
  files?: FileCount[];
  onChanges: () => void;
  /** Absent when no project is open. */
  onPreview?: () => void;
  onClose: () => void;
  children: ReactNode;
}

/** The panel beside the chat: what changed, and the user's own site. */
export default function SidePanel({ tab, files, onChanges, onPreview, onClose, children }: Props) {
  const item = 'chip h-8 aria-selected:bg-raised aria-selected:text-ink';
  return (
    <div
      className="side-panel"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        onClose();
      }}
    >
      <div role="tablist" aria-label={tr('Side panel')} className="app-drag side-tabs flex h-11 shrink-0 items-center gap-1 px-2.5">
        <button type="button" role="tab" aria-selected={tab === 'changes'} className={item} onClick={onChanges}>
          <Icon name="pencil" size={14} /> {tr('Changes')} {files && <PlusMinus files={files} />}
        </button>
        {onPreview && (
          <button type="button" role="tab" aria-selected={tab === 'preview'} className={item} onClick={onPreview}>
            <Icon name="monitor" size={14} /> {tr('Preview')}
          </button>
        )}
      </div>
      {children}
    </div>
  );
}
