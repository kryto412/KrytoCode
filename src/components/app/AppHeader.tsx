import Icon from '../Icon';
import Logo from '../Logo';
import type { ReactNode } from 'react';
import type { ToastState } from '../../hooks/useToast';
import Toast from './Toast';
import { tr } from '../../lib/i18n';

type Props = {
  zen: boolean;
  sidebar: boolean;
  onOpenSidebar: () => void;
  /** The open task. The home screen has its own heading. */
  title?: string;
  /** The project, before the title. */
  children?: ReactNode;
  /** Branch of the open worktree thread, when it can be merged into main. */
  mergeBranch?: string;
  onMerge: () => void;
  toast: ToastState | null;
  onToastDone: () => void;
  panelOpen: boolean;
  /** Absent while there is nothing the panel could show. */
  onTogglePanel?: () => void;
};

/** The draggable title bar above the conversation. Collapses in Zen mode. */
export default function AppHeader({ zen, sidebar, onOpenSidebar, title, children, mergeBranch, onMerge, toast, onToastDone, panelOpen, onTogglePanel }: Props) {
  const panelLabel = panelOpen ? tr('Close the side panel') : tr('Open the side panel');
  return (
    <header
      className={`app-drag title-bar relative z-20 flex shrink-0 items-center gap-1.5 pl-4 transition-[height,opacity] duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
        sidebar ? '' : 'mac-buttons'} ${
        zen ? 'pointer-events-none invisible h-0 overflow-hidden opacity-0' : 'h-11 opacity-100'
      }`}
    >
      {!sidebar && (
        <button
          type="button"
          aria-label={tr('Open sidebar')}
          title={tr('Open sidebar (Ctrl+B)')}
          onClick={() => {
            onOpenSidebar();
            // This button goes away, so hand focus to its counterpart in the sidebar.
            requestAnimationFrame(() => document.querySelector<HTMLElement>('[aria-label="Close sidebar"]')?.focus({ preventScroll: true }));
          }}
          className="icon-btn group relative -ml-1.5 text-ink"
        >
          <span className="transition-opacity duration-150 group-hover:opacity-0 group-focus-visible:opacity-0"><Logo size={18} /></span>
          <span className="absolute inset-0 grid place-items-center opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100">
            <Icon name="panel" />
          </span>
        </button>
      )}
      {children}
      {title && <h1 className="truncate font-semibold">{title}</h1>}
      {mergeBranch && (
        <button type="button" onClick={onMerge} title={tr('Merge {mergeBranch} into main', { mergeBranch })} className="chip shrink-0 text-xs">
          <Icon name="branch" size={14} />
          <span className="hidden sm:inline">{tr('Merge to main')}</span>
        </button>
      )}
      {toast && <Toast toast={toast} onDone={onToastDone} />}
      <span className={toast ? '' : 'ml-auto'} />
      {onTogglePanel && (
        <button type="button" aria-label={tr('Side panel')} aria-pressed={panelOpen} title={panelLabel} onClick={onTogglePanel} className="icon-btn aria-pressed:bg-raised aria-pressed:text-ink">
          <Icon name="panelRight" />
        </button>
      )}
    </header>
  );
}
