import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import type { Agent, Playbook, ThemeId, Thread } from '../types';
import { searchChats } from '../lib/chatStore';
import { projectOf } from '../lib/workspace';
import { tr, trn } from '../lib/i18n';
import { THEMES } from '../lib/themes';
import Icon from './Icon';
import Modal from './Modal';

interface CommandItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  run: () => void;
}

interface Props {
  agents: Agent[];
  playbooks: Playbook[];
  activeAgentId: string;
  activeTheme: ThemeId;
  sidebarOpen: boolean;
  zenMode: boolean;
  threads: Thread[];
  onOpenThread: (id: string) => void;
  onSideChat: () => void;
  onOpenAutomations?: () => void;
  onNewChat: () => void;
  onNewWorktree?: () => void;
  onOpenTasks?: () => void;
  onToggleSidebar: () => void;
  onToggleZen: () => void;
  onRunPlaybook: (playbook: Playbook) => void;
  onOpenSettings: () => void;
  onSelectTheme: (theme: ThemeId) => void;
  onSelectAgent: (id: string) => void;
  onClose: () => void;
}

/** Search (Ctrl+K): the user's tasks, by title or by what was said in them, and everything the app can do. */
export default function CommandPaletteModal({
  agents,
  playbooks,
  activeAgentId,
  activeTheme,
  sidebarOpen,
  zenMode,
  threads,
  onOpenThread,
  onSideChat,
  onOpenAutomations,
  onNewChat,
  onNewWorktree,
  onOpenTasks,
  onToggleSidebar,
  onToggleZen,
  onRunPlaybook,
  onOpenSettings,
  onSelectTheme,
  onSelectAgent,
  onClose,
}: Props) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);

  const needle = query.trim().toLowerCase();
  // Tasks whose messages contain the text, with the words around it.
  const [inText, setInText] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    if (needle.length < 2) return setInText(new Map());
    let live = true;
    const timer = setTimeout(() => {
      void searchChats(needle).then((hits) => live && setInText(new Map(hits.map((h) => [h.threadId, h.snippet]))));
    }, 200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [needle]);

  const items = useMemo<CommandItem[]>(() => {
    const tasks = threads
      .map((t) => ({ t, project: projectOf(t).name }))
      .filter(({ t, project }) => !needle || `${project} ${t.title}`.toLowerCase().includes(needle) || inText.has(t.id))
      .slice(0, needle ? 20 : 5)
      .map(({ t, project }) => ({ id: `task-${t.id}`, group: tr('Tasks'), label: t.title, hint: (needle && inText.get(t.id)) || project, run: () => onOpenThread(t.id) }));
    const actions = tr('Actions');
    const base: CommandItem[] = [
      { id: 'new-chat', group: actions, label: tr('New task'), hint: 'Ctrl+N', run: onNewChat },
      { id: 'side-chat', group: actions, label: tr('Side Chat'), hint: 'Ctrl+Shift+S', run: onSideChat },
      ...(onOpenTasks ? [{ id: 'open-tasks', group: actions, label: tr('Background tasks'), hint: 'Ctrl+Shift+T', run: onOpenTasks }] : []),
      ...(onOpenAutomations ? [{ id: 'automations', group: actions, label: tr('Automations'), run: onOpenAutomations }] : []),
      { id: 'open-settings', group: actions, label: tr('Settings'), hint: 'Ctrl+,', run: onOpenSettings },
      { id: 'toggle-sidebar', group: actions, label: sidebarOpen ? tr('Hide the sidebar') : tr('Show the sidebar'), hint: 'Ctrl+B', run: onToggleSidebar },
      { id: 'toggle-zen', group: actions, label: zenMode ? tr('Show everything again') : tr('Show only the chat'), hint: 'Ctrl+Shift+Z', run: onToggleZen },
      ...(onNewWorktree ? [{ id: 'new-worktree', group: actions, label: tr('New task on a separate copy'), hint: tr('Its own git branch'), run: onNewWorktree }] : []),
      ...playbooks.map((pb) => ({ id: `pb-${pb.id}`, group: tr('Playbooks'), label: pb.name, hint: trn(pb.steps.length, '{n} step', '{n} steps'), run: () => onRunPlaybook(pb) })),
      ...THEMES.map((t) => ({ id: `theme-${t.id}`, group: tr('Themes'), label: t.name, hint: t.id === activeTheme ? tr('In use') : undefined, run: () => onSelectTheme(t.id) })),
      ...agents.map((a) => ({ id: `agent-${a.id}`, group: tr('Agents'), label: tr(a.name), hint: a.id === activeAgentId ? tr('In use') : undefined, run: () => onSelectAgent(a.id) })),
    ];
    return [...tasks, ...(needle ? base.filter((item) => `${item.group} ${item.label}`.toLowerCase().includes(needle)) : base)];
  }, [threads, inText, agents, playbooks, activeAgentId, activeTheme, sidebarOpen, zenMode, needle, onOpenThread, onSideChat, onOpenAutomations, onNewChat, onNewWorktree, onOpenTasks, onToggleSidebar, onToggleZen, onRunPlaybook, onOpenSettings, onSelectTheme, onSelectAgent]);

  const clampedIndex = Math.min(selectedIndex, Math.max(0, items.length - 1));

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!items.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((clampedIndex + 1) % items.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((clampedIndex - 1 + items.length) % items.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      onClose(); // first, so a command that opens another dialog is not undone
      items[clampedIndex]?.run();
    }
  };

  return (
    <Modal title={tr('Search')} onClose={onClose} width="max-w-lg">
      <div onKeyDown={onKeyDown} className="flex flex-col">
        <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
          <Icon name="search" size={16} />
          <input
            type="search"
            autoFocus
            data-autofocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            placeholder={tr('Find a task, or something to do')}
            aria-label={tr('Search')}
            className="w-full bg-transparent text-sm outline-none"
          />
        </div>
        <ul className="max-h-80 overflow-y-auto p-2">
          {items.map((item, i) => (
            <li key={item.id}>
              {item.group !== items[i - 1]?.group && <p className="px-3 pt-2.5 pb-1 text-xs text-muted">{item.group}</p>}
              <button
                type="button"
                onClick={() => {
                  onClose();
                  item.run();
                }}
                onMouseEnter={() => setSelectedIndex(i)}
                className={`menu-item justify-between px-3 ${i === clampedIndex ? 'bg-raised text-ink' : 'text-muted'}`}
              >
                <span className="min-w-0 shrink-[2] truncate text-ink">{item.label}</span>
                {item.hint && <span className="max-w-[55%] shrink-0 truncate text-xs text-muted">{item.hint}</span>}
              </button>
            </li>
          ))}
          {!items.length && <li className="px-3 py-6 text-center text-muted">{tr('Nothing matches.')}</li>}
        </ul>
      </div>
    </Modal>
  );
}
