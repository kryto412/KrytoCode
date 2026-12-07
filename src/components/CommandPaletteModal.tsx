import { useMemo, useState, type KeyboardEvent } from 'react';
import type { Agent, Playbook, ThemeId } from '../types';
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

const THEMES: { id: ThemeId; name: string }[] = [
  { id: 'obsidian', name: 'Obsidian Dark' },
  { id: 'light', name: 'Crisp Light' },
  { id: 'midnight', name: 'Midnight Slate' },
  { id: 'sand', name: 'Warm Sand' },
  { id: 'nord', name: 'Nord Frost' },
  { id: 'rose', name: 'Graphite Rose' },
];

export default function CommandPaletteModal({
  agents,
  playbooks,
  activeAgentId,
  activeTheme,
  sidebarOpen,
  zenMode,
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

  const items = useMemo<CommandItem[]>(() => {
    const base: CommandItem[] = [
      { id: 'new-chat', group: 'Actions', label: 'New Chat', hint: 'Create fresh thread', run: onNewChat },
      ...(onNewWorktree ? [{ id: 'new-worktree', group: 'Actions', label: 'New worktree thread', hint: 'Isolated git branch', run: onNewWorktree }] : []),
      ...(onOpenTasks ? [{ id: 'open-tasks', group: 'Actions', label: 'Background tasks', hint: 'Ctrl+Shift+T', run: onOpenTasks }] : []),
      { id: 'toggle-zen', group: 'Actions', label: zenMode ? 'Exit Zen Focus' : 'Enter Zen Focus', hint: 'Ctrl+Shift+Z', run: onToggleZen },
      { id: 'toggle-sidebar', group: 'Actions', label: sidebarOpen ? 'Hide Sidebar' : 'Show Sidebar', hint: 'Ctrl+B', run: onToggleSidebar },
      { id: 'open-settings', group: 'Actions', label: 'Open Settings', hint: 'Ctrl+,', run: onOpenSettings },
      ...playbooks.map((pb) => ({
        id: `pb-${pb.id}`,
        group: 'Playbooks',
        label: pb.name,
        hint: `${pb.steps.length} step${pb.steps.length === 1 ? '' : 's'}`,
        run: () => onRunPlaybook(pb),
      })),
      ...THEMES.map((t) => ({
        id: `theme-${t.id}`,
        group: 'Themes',
        label: `Theme: ${t.name}`,
        hint: t.id === activeTheme ? 'Active' : undefined,
        run: () => onSelectTheme(t.id),
      })),
      ...agents.map((a) => ({
        id: `agent-${a.id}`,
        group: 'Agents',
        label: `Agent: ${a.name}`,
        hint: a.id === activeAgentId ? 'Active' : a.about,
        run: () => onSelectAgent(a.id),
      })),
    ];
    const needle = query.trim().toLowerCase();
    if (!needle) return base;
    return base.filter((item) => `${item.group} ${item.label} ${item.hint ?? ''}`.toLowerCase().includes(needle));
  }, [agents, playbooks, activeAgentId, activeTheme, sidebarOpen, zenMode, query, onNewChat, onNewWorktree, onOpenTasks, onToggleSidebar, onToggleZen, onRunPlaybook, onOpenSettings, onSelectTheme, onSelectAgent]);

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
    <Modal title="Command Palette" onClose={onClose} width="max-w-lg">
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
            placeholder="Search New Chat, Themes, Agents, Settings, Toggle Sidebar…"
            aria-label="Search commands"
            className="w-full bg-transparent text-sm outline-none"
          />
        </div>
        <ul className="max-h-80 overflow-y-auto p-2">
          {items.map((item, i) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  item.run();
                }}
                onMouseEnter={() => setSelectedIndex(i)}
                className={`menu-item justify-between px-3 py-2 ${i === clampedIndex ? 'bg-raised text-ink' : 'text-muted'}`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className="rounded bg-sidebar px-1.5 py-0.5 text-[11px] font-medium text-muted">{item.group}</span>
                  <span className="truncate font-medium text-ink">{item.label}</span>
                </span>
                {item.hint && <span className="shrink-0 text-xs text-muted">{item.hint}</span>}
              </button>
            </li>
          ))}
          {!items.length && <li className="px-3 py-6 text-center text-muted">No matching commands.</li>}
        </ul>
      </div>
    </Modal>
  );
}
