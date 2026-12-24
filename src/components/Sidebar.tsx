import { useState } from 'react';
import { ageText } from '../lib/schedule';
import { folderName, projectOf } from '../lib/workspace';
import type { State } from '../lib/status';
import type { Thread } from '../types';
import AccountMenu from './AccountMenu';
import Icon from './Icon';
import Logo from './Logo';
import StateMark from './StateMark';
import TasksButton from './tasks/TasksButton';
import { tr } from '../lib/i18n';

interface Props {
  open: boolean;
  threads: Thread[];
  activeId: string | null;
  stateOf: (thread: Thread) => State;
  /** When the user last wrote in a task, if known. */
  atOf: (thread: Thread) => number | undefined;
  /** One line on how a task ended. */
  noteOf: (thread: Thread) => string;
  /** The open project, listed even before it has a task. */
  workspaceDir: string | null;
  /** Absent in the browser build, which cannot open folders. */
  onOpenFolder?: () => void;
  onNewIn: (dir: string) => void;
  onSearch: () => void;
  onClose: () => void;
  onNew: () => void;
  onSelect: (id: string) => void;
  onSettings: (tab?: string) => void;
  /** Absent in the browser build, where nothing can run by itself. */
  onAutomations?: () => void;
  checkFailing: boolean;
  onOpenTasks: () => void;
}

export default function Sidebar({ open, threads, activeId, stateOf, atOf, noteOf, workspaceDir, onOpenFolder, onNewIn, onSearch, onClose, onNew, onSelect, onSettings, onAutomations, checkFailing, onOpenTasks }: Props) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const toggle = (key: string) =>
    setCollapsed((s) => {
      const next = new Set(s);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const groups = new Map([...(workspaceDir ? [[workspaceDir, folderName(workspaceDir)] as const] : []), ...threads.map((t) => [projectOf(t).key, projectOf(t).name] as const)]);

  return (
    <>
      <div
        aria-hidden="true"
        onClick={onClose}
        className={`fixed inset-0 z-30 bg-black/50 backdrop-blur-[2px] transition-opacity duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)] md:hidden ${open ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
      />
      {/* The width collapses while the inner column keeps its fixed 264px size, so text never squishes mid-motion. */}
      <aside
        inert={!open}
        aria-label={tr('Sidebar')}
        className={`fixed inset-y-0 left-0 z-40 shrink-0 overflow-hidden transition-[width,opacity,transform] duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)] md:static ${
          open ? 'w-[264px] translate-x-0 opacity-100' : 'pointer-events-none w-[264px] -translate-x-full opacity-0 md:w-0 md:-translate-x-4'
        }`}
      >
        <div className="h-full w-[264px] shrink-0">
        <div className="studio-sidebar h-full overflow-hidden">
        <div className="flex h-full flex-col">
        <div className="app-drag mac-buttons flex h-11 shrink-0 items-center justify-between pr-2 pl-4">
          <span className="flex items-center gap-2.5 font-semibold" translate="no">
            <Logo /> KrytoCode
          </span>
          <button type="button" className="icon-btn" aria-label={tr('Close sidebar')} title={tr('Close sidebar (Ctrl+B)')} onClick={onClose}>
            <Icon name="panel" />
          </button>
        </div>

        <nav aria-label={tr('Primary')} className="grid gap-0.5 px-2">
          <button type="button" className="menu-item text-mid aria-[current=page]:bg-raised aria-[current=page]:text-ink" aria-current={activeId ? undefined : 'page'} onClick={onNew}>
            <Icon name="compose" /> {tr('New task')} <kbd aria-hidden="true" className="ml-auto font-sans text-xs text-muted">Ctrl N</kbd>
          </button>
          <button type="button" className="menu-item text-mid" onClick={onSearch}>
            <Icon name="search" /> {tr('Search')} <kbd aria-hidden="true" className="ml-auto font-sans text-xs text-muted">Ctrl K</kbd>
          </button>
          {onAutomations && (
            <button type="button" className="menu-item text-mid" onClick={onAutomations}>
              <Icon name="clock" /> {tr('Automations')}
              {checkFailing && (
                <span className="ml-auto flex shrink-0 items-center gap-2 text-sm whitespace-nowrap text-mid">
                  {tr('Check failed')} <StateMark state="turn" />
                </span>
              )}
            </button>
          )}
          <TasksButton onOpen={onOpenTasks} />
        </nav>

        <div className="mt-4 flex h-7 shrink-0 items-center justify-between pr-2 pl-4 text-xs text-muted">
          {tr('Projects')}
          {onOpenFolder && (
            <button type="button" className="icon-btn size-6" aria-label={tr('Add a project')} title={tr('Add a project')} onClick={onOpenFolder}>
              <Icon name="plus" size={14} />
            </button>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2">
          {[...groups].map(([folder, name]) => {
            const inFolder = threads.filter((t) => projectOf(t).key === folder);
            const ids = new Set(inFolder.map((t) => t.id));
            // A fork sits under its parent when both are in this group; otherwise it is a top-level row.
            const childrenOf = (id: string) => inFolder.filter((t) => t.forkedFrom?.id === id);
            const roots = inFolder.filter((t) => !t.forkedFrom || !ids.has(t.forkedFrom.id));
            const closed = collapsed.has(folder);
            const row = (t: Thread, depth: number): React.ReactNode => {
              const kids = childrenOf(t.id);
              const kidsClosed = collapsed.has(t.id);
              const state = stateOf(t);
              const at = atOf(t);
              return (
                <li key={t.id}>
                  <div className="group/row flex items-center">
                    <button
                      type="button"
                      className={`menu-item min-w-0 flex-1 text-mid aria-[current=page]:bg-raised aria-[current=page]:text-ink ${depth ? 'pl-12' : 'pl-[2.125rem]'}`}
                      title={`${t.title}\n${noteOf(t)}`}
                      aria-current={t.id === activeId ? 'page' : undefined}
                      onClick={() => onSelect(t.id)}
                    >
                      <span className="min-w-0 truncate">{t.title}</span>
                      {kids.length > 0 && (
                        <span
                          role="button"
                          tabIndex={0}
                          aria-label={kidsClosed ? tr('Show forks') : tr('Hide forks')}
                          aria-expanded={!kidsClosed}
                          className="grid shrink-0 place-items-center text-muted hover:text-ink"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggle(t.id);
                          }}
                          onKeyDown={(e) => {
                            if (e.key !== 'Enter' && e.key !== ' ') return;
                            e.preventDefault();
                            e.stopPropagation();
                            toggle(t.id);
                          }}
                        >
                          <span className={`transition-transform duration-150 ${kidsClosed ? '-rotate-90' : ''}`}>
                            <Icon name="chevron" size={12} />
                          </span>
                        </span>
                      )}
                      <span className="ml-auto flex shrink-0 items-center gap-2">
                        {t.worktree && (
                          <span title={tr('Worktree: {branch}', { branch: t.worktree.branch })} className="flex max-w-20 items-center gap-1 text-[11px] text-good">
                            <Icon name="branch" size={11} />
                            <span className="truncate">{t.worktree.branch.split('/').pop()}</span>
                          </span>
                        )}
                        {/* What needs attention is marked; a finished task says how long ago it was. */}
                        {state === 'turn' || state === 'working' || state === 'bad' ? (
                          <StateMark state={state} label={state === 'turn' ? tr('Your turn') : state === 'working' ? tr('Working') : tr('Stopped with an error')} />
                        ) : (
                          at && <time className="text-xs text-muted">{ageText(at)}</time>
                        )}
                      </span>
                    </button>
                  </div>
                  {kids.length > 0 && !kidsClosed && <ul>{kids.map((k) => row(k, depth + 1))}</ul>}
                </li>
              );
            };
            return (
              <section key={folder} aria-label={name} className="mb-1.5">
                <div className="group/head relative">
                <button type="button" aria-expanded={!closed} className="menu-item pr-9 text-mid" title={folder} onClick={() => toggle(folder)}>
                  <Icon name="folder" />
                  <span className="truncate">{name}</span>
                  <span className={`opacity-0 transition-[transform,opacity] group-hover/head:opacity-100 group-focus-visible/head:opacity-100 ${closed ? 'opacity-100' : ''} duration-150 ${closed ? '-rotate-90' : ''}`}>
                    <Icon name="chevron" size={12} />
                  </span>
                </button>
                {/[\\/]/.test(folder) && (
                  <button type="button" className="icon-btn absolute top-0.5 right-1 opacity-0 group-hover/head:opacity-100 focus-visible:opacity-100" aria-label={tr('New task in {project}', { project: name })} title={tr('New task in {project}', { project: name })} onClick={() => onNewIn(folder)}>
                    <Icon name="compose" size={14} />
                  </button>
                )}
                </div>
                {!closed && (roots.length ? <ul>{roots.map((t) => row(t, 0))}</ul> : <p className="py-1 pl-[2.125rem] text-sm text-muted">{tr('No tasks yet')}</p>)}
              </section>
            );
          })}
                  </div>

        <div className="relative flex items-center gap-1 p-2">
          <button type="button" className="menu-item min-w-0 text-mid" aria-label={tr('Settings')} title={tr('Settings (Ctrl+,)')} onClick={() => onSettings()}>
            <Icon name="gear" /> {tr('Settings')}
          </button>
          <AccountMenu onSettings={onSettings} />
        </div>
        </div>
        </div>
        </div>
      </aside>
    </>
  );
}
