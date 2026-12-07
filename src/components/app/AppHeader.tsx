import Icon from '../Icon';
import type { ToastState } from '../../hooks/useToast';
import Toast from './Toast';
import TasksButton from '../tasks/TasksButton';

const LOGO = new URL('../../../build/icon.ico', import.meta.url).href;

type Props = {
  zen: boolean;
  sidebar: boolean;
  onOpenSidebar: () => void;
  title: string;
  /** Branch of the open worktree thread, when it can be merged into main. */
  mergeBranch?: string;
  onMerge: () => void;
  toast: ToastState | null;
  onToastDone: () => void;
  sideChat: boolean;
  onToggleSideChat: () => void;
  onOpenTasks: () => void;
};

/** The draggable title bar above the conversation. Collapses in Zen mode. */
export default function AppHeader({ zen, sidebar, onOpenSidebar, title, mergeBranch, onMerge, toast, onToastDone, sideChat, onToggleSideChat, onOpenTasks }: Props) {
  return (
    <header
      className={`app-drag flex shrink-0 items-center gap-2 overflow-hidden pl-3 transition-[height,opacity] duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
        zen ? 'pointer-events-none h-0 opacity-0' : 'h-12 opacity-100'
      }`}
      style={{ paddingRight: window.krytocode?.window ? 144 : 12 }}
    >
      {!sidebar && (
        <button
          type="button"
          aria-label="Open sidebar"
          title="Open sidebar (Ctrl+B)"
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
      <h1 className="truncate font-medium text-muted">{title}</h1>
      {mergeBranch && (
        <button type="button" onClick={onMerge} title={`Merge ${mergeBranch} into main`} className="chip shrink-0 text-xs">
          <Icon name="branch" size={14} />
          <span className="hidden sm:inline">Merge to main</span>
        </button>
      )}
      {toast && <Toast toast={toast} onDone={onToastDone} />}
      <span className={toast ? '' : 'ml-auto'}>
        <TasksButton onOpen={onOpenTasks} />
      </span>
      <button
        type="button"
        aria-label="Toggle Side Chat"
        aria-pressed={sideChat}
        title="Side Chat (Ctrl+Shift+S)"
        onClick={onToggleSideChat}
        className={`chip text-xs ${sideChat ? 'bg-raised text-ink' : ''}`}
      >
        <Icon name="panelRight" size={14} />
        <span className="hidden sm:inline">Side Chat</span>
      </button>
    </header>
  );
}
