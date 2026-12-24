import Icon from '../Icon';
import type { ReactNode } from 'react';
import type { ToastState } from '../../hooks/useToast';
import Toast from './Toast';
import { tr } from '../../lib/i18n';

const LOGO = new URL('../../../build/icon.ico', import.meta.url).href;

type Props = {
  zen: boolean;
  sidebar: boolean;
  onOpenSidebar: () => void;
  /** The open task, or what the screen shows; absent on the first start, which has its own heading. */
  title?: string;
  /** The project controls beside the title. */
  children?: ReactNode;
  /** Branch of the open worktree thread, when it can be merged into main. */
  mergeBranch?: string;
  onMerge: () => void;
  toast: ToastState | null;
  onToastDone: () => void;
  /** Absent when no project is open. */
  onTogglePreview?: () => void;
  previewOpen: boolean;
  /** Absent until this task has changed something. */
  onToggleChanges?: () => void;
  changesOpen: boolean;
  changesDisabled: boolean;
};

/** The draggable title bar above the conversation. Collapses in Zen mode. */
export default function AppHeader({ zen, sidebar, onOpenSidebar, title, children, mergeBranch, onMerge, toast, onToastDone, onTogglePreview, previewOpen, onToggleChanges, changesOpen, changesDisabled }: Props) {
  return (
    <header
      className={`app-drag relative z-20 flex shrink-0 items-center gap-1.5 pl-4 transition-[height,opacity] duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
        zen ? 'pointer-events-none invisible h-0 overflow-hidden opacity-0' : `h-11 border-b opacity-100 ${title ? 'border-line' : 'border-transparent'}`
      }`}
      style={{ paddingRight: window.krytocode?.window ? 144 : 12 }}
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
          className="group relative grid size-8 place-items-center rounded-full transition-colors duration-150 hover:bg-raised active:scale-[0.97]"
        >
          <img src={LOGO} alt="" className="size-6 transition-opacity duration-150 group-hover:opacity-0 group-focus-visible:opacity-0" />
          <span className="absolute inset-0 grid place-items-center text-ink opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100">
            <Icon name="panelOpen" size={16} />
          </span>
        </button>
      )}
      {title && <h1 className="truncate pl-1 font-semibold">{title}</h1>}
      {children}
      {mergeBranch && (
        <button type="button" onClick={onMerge} title={tr('Merge {mergeBranch} into main', { mergeBranch })} className="chip shrink-0 text-xs">
          <Icon name="branch" size={14} />
          <span className="hidden sm:inline">{tr('Merge to main')}</span>
        </button>
      )}
      {toast && <Toast toast={toast} onDone={onToastDone} />}
      <span className={toast ? '' : 'ml-auto'} />
      {onToggleChanges && (
        <button type="button" aria-pressed={changesOpen} disabled={changesDisabled} title={changesOpen ? tr('Close the changes') : tr('See what the last reply changed')} onClick={onToggleChanges} className={`chip whitespace-nowrap disabled:opacity-50 ${changesOpen ? 'bg-raised text-ink' : ''}`}>
          {tr('Changes')}
        </button>
      )}
      {onTogglePreview && (
        <button
          type="button"
          aria-label={tr('Toggle preview')}
          aria-pressed={previewOpen}
          title={previewOpen ? tr('Close the preview') : tr('See your site beside the chat')}
          onClick={onTogglePreview}
          className={`chip whitespace-nowrap ${previewOpen ? 'bg-raised text-ink' : ''}`}
        >
          <Icon name="monitor" size={14} />
          <span className="hidden sm:inline">{tr('Preview')}</span>
        </button>
      )}
    </header>
  );
}
