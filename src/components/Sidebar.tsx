import { Button, Glass, SearchField } from 'glisse';
import { useEffect, useRef, useState } from 'react';
import type { Thread } from '../types';
import AccountMenu from './AccountMenu';
import Icon from './Icon';

interface Props {
  open: boolean;
  threads: Thread[];
  activeId: string | null;
  searching: boolean;
  onSearching: (on: boolean) => void;
  onClose: () => void;
  onNew: () => void;
  onSelect: (id: string) => void;
  onSettings: (tab?: string) => void;
}

export default function Sidebar({ open, threads, activeId, searching, onSearching, onClose, onNew, onSelect, onSettings }: Props) {
  const [query, setQuery] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const needle = searching ? query.trim().toLowerCase() : '';
  const shown = threads.filter((t) => `${t.folder} ${t.title}`.toLowerCase().includes(needle));
  const folders = [...new Set(shown.map((t) => t.folder))];

  useEffect(() => {
    if (searching && open) input.current?.focus();
  }, [searching, open]);

  return (
    <>
      <div
        aria-hidden="true"
        onClick={onClose}
        className={`fixed inset-0 z-30 bg-black/50 backdrop-blur-[2px] transition-opacity duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)] md:hidden ${open ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
      />
      {/* The width collapses while the inner column keeps its fixed 240px size, so text never squishes mid-motion. */}
      <aside
        inert={!open}
        aria-label="Sidebar"
        className={`fixed inset-y-0 left-0 z-40 shrink-0 overflow-hidden transition-[width,opacity,transform] duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)] md:static ${
          open ? 'w-[256px] translate-x-0 opacity-100' : 'pointer-events-none w-[256px] -translate-x-full opacity-0 md:w-0 md:-translate-x-4'
        }`}
      >
        <div className="h-full w-[256px] shrink-0 p-2 pr-0 max-md:bg-canvas">
        <Glass className="h-full" style={{ borderRadius: 24, overflow: 'hidden' }}>
        <div className="flex h-full flex-col">
        <div className="app-drag flex h-12 shrink-0 items-center justify-between px-3">
          <span className="display flex items-center gap-2 text-[11px] uppercase" translate="no">
            <span aria-hidden="true" className="grid size-6 place-items-center rounded-full bg-gradient-to-b from-accent to-muted text-[11px] text-accent-ink">K</span>
            KrytoCode
          </span>
          <button type="button" className="icon-btn" aria-label="Close sidebar" title="Close sidebar (Ctrl+B)" onClick={onClose}>
            <Icon name="panel" />
          </button>
        </div>

        <nav aria-label="Primary" className="grid gap-0.5 px-2">
          <Button className="mb-1 w-full" size="md" icon={<Icon name="plus" />} onClick={onNew}>
            New
          </Button>
          <button type="button" className="menu-item" aria-expanded={searching} onClick={() => onSearching(!searching)}>
            <Icon name="search" /> Search
          </button>
          {searching && (
            <SearchField
              ref={input}
              className="search-wide"
              size="md"
              aria-label="Search conversations"
              placeholder="Filter conversations…"
              value={query}
              onValueChange={setQuery}
              onKeyDown={(e) => e.key === 'Escape' && onSearching(false)}
            />
          )}
        </nav>

        <div className="mt-3 min-h-0 flex-1 overflow-y-auto px-2">
          {folders.map((folder) => (
            <details key={folder} open className="mb-2">
              <summary className="menu-item list-none font-medium text-muted">
                <Icon name="folder" /> {folder}
              </summary>
              <ul>
                {shown
                  .filter((t) => t.folder === folder)
                  .map((t) => (
                    <li key={t.id}>
                      <button type="button" className="menu-item pl-8 text-muted aria-[current=page]:bg-raised aria-[current=page]:text-ink" aria-current={t.id === activeId ? 'page' : undefined} onClick={() => onSelect(t.id)}>
                        {t.status && (
                          <span
                            aria-label={`Status: ${t.status}`}
                            title={t.status}
                            className={`size-2 shrink-0 rounded-full ${t.status === 'working' ? 'bg-accent' : t.status === 'done' ? 'bg-good' : 'bg-warn'}`}
                          />
                        )}
                        <span className="min-w-0 flex-1 truncate">{t.title}</span>
                        {t.worktree && (
                          <span title={`Worktree: ${t.worktree.branch}`} className="flex max-w-16 shrink-0 items-center gap-0.5 rounded bg-raised px-1 text-[11px] text-muted">
                            <Icon name="branch" size={10} />
                            <span className="truncate">{t.worktree.branch.split('/').pop()}</span>
                          </span>
                        )}
                      </button>
                    </li>
                  ))}
              </ul>
            </details>
          ))}
          {!shown.length && <p className="px-2 text-muted">{threads.length ? 'No conversations match.' : 'No conversations yet.'}</p>}
        </div>

        <AccountMenu onSettings={onSettings} />
        </div>
        </Glass>
        </div>
      </aside>
    </>
  );
}
