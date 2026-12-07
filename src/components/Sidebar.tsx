import { Button, Glass, SearchField } from 'glisse';
import { useEffect, useRef, useState } from 'react';
import { searchChats } from '../lib/chatStore';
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
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const toggle = (key: string) =>
    setCollapsed((s) => {
      const next = new Set(s);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  // Conversations that belong to no project are filed under "Chats"; show that as "No folder".
  const label = (folder: string) => (folder === 'Chats' ? 'No folder' : folder);
  const input = useRef<HTMLInputElement>(null);
  const needle = searching ? query.trim().toLowerCase() : '';
  // Matches inside messages, keyed by thread id, with a snippet of the matching text.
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
  const shown = threads.filter((t) => `${t.folder} ${t.title}`.toLowerCase().includes(needle) || inText.has(t.id));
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
              placeholder="Search titles and messages…"
              value={query}
              onValueChange={setQuery}
              onKeyDown={(e) => e.key === 'Escape' && onSearching(false)}
            />
          )}
        </nav>

        <div className="mt-4 min-h-0 flex-1 overflow-y-auto px-2">
          {folders.map((folder) => {
            const inFolder = shown.filter((t) => t.folder === folder);
            const ids = new Set(inFolder.map((t) => t.id));
            // A fork sits under its parent when both are in this group; otherwise it is a top-level row.
            const childrenOf = (id: string) => inFolder.filter((t) => t.forkedFrom?.id === id);
            const roots = inFolder.filter((t) => !t.forkedFrom || !ids.has(t.forkedFrom.id));
            const closed = collapsed.has(folder) && !needle;
            const row = (t: Thread, depth: number): React.ReactNode => {
              const kids = childrenOf(t.id);
              const kidsClosed = collapsed.has(t.id) && !needle;
              return (
                <li key={t.id}>
                  <div className="group/row flex items-center">
                    <button
                      type="button"
                      className={`menu-item min-w-0 flex-1 text-muted aria-[current=page]:bg-raised aria-[current=page]:text-ink ${depth ? 'pl-6' : ''}`}
                      aria-current={t.id === activeId ? 'page' : undefined}
                      onClick={() => onSelect(t.id)}
                    >
                      <span className="flex min-w-0 flex-col items-start">
                        <span className="w-full truncate">{t.title}</span>
                        {needle && inText.has(t.id) && <span className="w-full truncate text-[11px] text-muted">{inText.get(t.id)}</span>}
                      </span>
                      {kids.length > 0 && (
                        <span
                          role="button"
                          tabIndex={0}
                          aria-label={kidsClosed ? 'Show forks' : 'Hide forks'}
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
                          <span title={`Worktree: ${t.worktree.branch}`} className="flex max-w-20 items-center gap-1 text-[11px] text-good">
                            <Icon name="branch" size={11} />
                            <span className="truncate">{t.worktree.branch.split('/').pop()}</span>
                          </span>
                        )}
                        {t.status && (
                          <span
                            aria-label={`Status: ${t.status}`}
                            title={t.status}
                            className={`size-2 rounded-full ${t.status === 'working' ? 'bg-accent' : t.status === 'done' ? 'bg-good' : 'bg-warn'}`}
                          />
                        )}
                      </span>
                    </button>
                  </div>
                  {kids.length > 0 && !kidsClosed && <ul>{kids.map((k) => row(k, depth + 1))}</ul>}
                </li>
              );
            };
            return (
              <section key={folder} aria-label={label(folder)} className="mb-3">
                <button type="button" aria-expanded={!closed} className="group/head flex w-full items-center gap-1 rounded-lg px-2.5 py-1 text-left text-xs font-medium text-muted hover:text-ink" onClick={() => toggle(folder)}>
                  <span className="truncate">{label(folder)}</span>
                  <span className={`transition-transform duration-150 ${closed ? '-rotate-90' : ''}`}>
                    <Icon name="chevron" size={12} />
                  </span>
                </button>
                {!closed && <ul className="mt-0.5">{roots.map((t) => row(t, 0))}</ul>}
              </section>
            );
          })}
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
