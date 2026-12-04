import { useEffect, useRef, useState } from 'react';
import { platform } from '../lib/platform';
import type { Model } from '../types';
import Icon from './Icon';
import { Reply } from './Message';

interface SideMessage {
  id: number;
  from: 'user' | 'agent';
  text: string;
  error?: boolean;
}

export interface ScratchItem {
  id: number;
  text: string;
  createdAt: string;
}

interface Props {
  open: boolean;
  tab: 'chat' | 'scratchpad';
  onTabChange: (tab: 'chat' | 'scratchpad') => void;
  models: Model[];
  scratchItems: ScratchItem[];
  onAddScratch: (text: string) => void;
  onRemoveScratch: (id: number) => void;
  onSendToMain: (text: string) => void;
  onClose: () => void;
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const box = document.createElement('textarea');
    box.value = text;
    box.style.cssText = 'position:fixed;opacity:0';
    document.body.append(box);
    box.select();
    document.execCommand('copy');
    box.remove();
  }
}

export default function SideChatDrawer({
  open,
  tab,
  onTabChange,
  models,
  scratchItems,
  onAddScratch,
  onRemoveScratch,
  onSendToMain,
  onClose,
}: Props) {
  const [messages, setMessages] = useState<SideMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [noteDraft, setNoteDraft] = useState('');
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [streaming, setStreaming] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const nextId = useRef(1);

  const fastModel =
    models.find((m) => m.tier === 'local') ??
    models.find((m) => m.provider === 'groq') ??
    models.find((m) => m.tier === 'free') ??
    models[0];

  useEffect(() => {
    if (open && tab === 'chat') inputRef.current?.focus();
  }, [open, tab]);

  useEffect(() => {
    if (streamRef.current) streamRef.current.scrollTop = streamRef.current.scrollHeight;
  }, [messages]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const send = async () => {
    const q = draft.trim();
    if (!q || streaming) return;
    setDraft('');
    const userId = nextId.current++;
    const replyId = nextId.current++;
    const history = messages
      .filter((m) => !m.error && m.text)
      .map((m) => ({ role: m.from === 'user' ? ('user' as const) : ('assistant' as const), content: m.text }));

    setMessages((prev) => [...prev, { id: userId, from: 'user', text: q }, { id: replyId, from: 'agent', text: '' }]);

    if (!fastModel) {
      setMessages((prev) =>
        prev.map((m) => (m.id === replyId ? { ...m, error: true, text: 'No model connected yet.' } : m)),
      );
      return;
    }

    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setStreaming(true);
    try {
      await platform.chat(
        {
          provider: fastModel.provider,
          modelId: fastModel.modelId,
          system: 'You are a concise side-chat assistant. Answer quick syntax, concept, or debugging questions directly.',
          messages: [...history.slice(-12), { role: 'user', content: q }],
        },
        (delta) =>
          setMessages((prev) => prev.map((m) => (m.id === replyId ? { ...m, text: m.text + delta } : m))),
        ctrl.signal,
      );
    } catch (err) {
      if (!ctrl.signal.aborted) {
        const msg = err instanceof Error ? err.message : String(err);
        setMessages((prev) =>
          prev.map((m) => (m.id === replyId ? { ...m, error: true, text: m.text ? `${m.text}\n\n${msg}` : msg } : m)),
        );
      }
    } finally {
      setStreaming(false);
      abortRef.current = null;
    }
  };

  const clear = () => {
    abortRef.current?.abort();
    setMessages([]);
    setStreaming(false);
  };

  const addNote = () => {
    const clean = noteDraft.trim();
    if (!clean) return;
    onAddScratch(clean);
    setNoteDraft('');
  };

  return (
    <>
      <div
        aria-hidden="true"
        onClick={onClose}
        className={`fixed inset-0 z-30 bg-black/50 backdrop-blur-[2px] transition-opacity duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)] lg:hidden ${
          open ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
      />
      <aside
        inert={!open}
        aria-label="Side Chat and Scratchpad"
        className={`fixed inset-y-0 right-0 z-40 shrink-0 overflow-hidden border-line bg-sidebar transition-[width,opacity,transform] duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)] lg:static ${
          open ? 'w-[340px] translate-x-0 border-l opacity-100' : 'pointer-events-none w-[340px] translate-x-full opacity-0 lg:w-0 lg:translate-x-4'
        }`}
      >
        <div className="flex h-full w-[340px] shrink-0 flex-col">
        <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[var(--border)] px-3">
          <div role="tablist" aria-label="Side drawer tabs" className="flex items-center gap-1">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'chat'}
              onClick={() => onTabChange('chat')}
              className="min-h-7 rounded-md px-2 text-xs font-medium text-muted aria-selected:bg-raised aria-selected:text-ink"
            >
              Side Chat
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'scratchpad'}
              onClick={() => onTabChange('scratchpad')}
              className="flex min-h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted aria-selected:bg-raised aria-selected:text-ink"
            >
              <span>Scratchpad</span>
              {scratchItems.length > 0 && (
                <span className="rounded-full bg-surface px-1.5 py-0.5 text-[11px]">{scratchItems.length}</span>
              )}
            </button>
          </div>
          <div className="flex items-center gap-1">
            {tab === 'chat' && messages.length > 0 && (
              <button type="button" onClick={clear} className="chip min-h-7 px-2 text-xs">
                Clear
              </button>
            )}
            <button type="button" className="icon-btn size-7" aria-label="Close Side Chat" title="Close (Ctrl+Shift+S)" onClick={onClose}>
              <Icon name="close" size={14} />
            </button>
          </div>
        </header>

        {tab === 'chat' ? (
          <>
            <div className="border-b border-[var(--border)] bg-surface/40 px-3 py-1 text-[11px] text-muted">
              Fast model: <span className="text-ink">{fastModel ? fastModel.name : 'None connected'}</span>
            </div>
            <div ref={streamRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 text-xs">
              {!messages.length && (
                <p className="py-8 text-center text-muted">
                  Temporary scratchpad chat. Ask quick syntax or regex questions without polluting your main thread context.
                </p>
              )}
              {messages.map((m) => (
                <div key={m.id} className={`flex flex-col gap-1 ${m.from === 'user' ? 'items-end' : 'items-start'}`}>
                  <div
                    className={`max-w-[92%] min-w-0 rounded-xl px-3 py-2 leading-relaxed break-words ${
                      m.from === 'user'
                        ? 'bg-surface whitespace-pre-wrap text-ink'
                        : m.error
                          ? 'bg-bad/10 whitespace-pre-wrap text-bad'
                          : 'border border-[var(--border)] bg-canvas/60 text-ink'
                    }`}
                  >
                    {m.from === 'agent' && !m.error && m.text ? <Reply text={m.text} /> : m.text || (streaming && m.from === 'agent' ? 'Thinking…' : '')}
                  </div>
                  {m.from === 'agent' && !m.error && m.text && (
                    <button
                      type="button"
                      onClick={() => onSendToMain(m.text)}
                      className="chip min-h-6 px-1.5 text-[11px]"
                    >
                      Send to Main Chat
                    </button>
                  )}
                </div>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
              className="flex shrink-0 items-center gap-1.5 border-t border-[var(--border)] p-2.5"
            >
              <input
                ref={inputRef}
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Quick side question…"
                aria-label="Quick side question"
                className="field min-h-8 flex-1 text-xs"
              />
              {streaming ? (
                <button
                  type="button"
                  aria-label="Stop side chat"
                  onClick={() => abortRef.current?.abort()}
                  className="grid size-8 shrink-0 place-items-center rounded-full bg-accent text-accent-ink"
                >
                  <Icon name="stop" size={12} />
                </button>
              ) : (
                <button
                  type="submit"
                  aria-label="Send side question"
                  disabled={!draft.trim()}
                  className="grid size-8 shrink-0 place-items-center rounded-full bg-accent text-accent-ink disabled:opacity-30"
                >
                  <Icon name="send" size={14} />
                </button>
              )}
            </form>
          </>
        ) : (
          <>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                addNote();
              }}
              className="flex shrink-0 items-center gap-1.5 border-b border-[var(--border)] p-2.5"
            >
              <input
                type="text"
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                placeholder="Pin a note or command…"
                aria-label="Add scratchpad note"
                className="field min-h-8 flex-1 text-xs"
              />
              <button type="submit" className="btn min-h-8 px-2.5 text-xs" disabled={!noteDraft.trim()}>
                Add
              </button>
            </form>
            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              {scratchItems.length > 0 ? (
                <ul className="grid gap-2">
                  {scratchItems.map((item) => (
                    <li key={item.id} className="rounded-xl border border-[var(--border)] bg-surface p-2.5 text-xs">
                      <p className="mb-2 max-h-36 overflow-y-auto font-mono text-[11px] leading-relaxed break-words whitespace-pre-wrap text-ink">
                        {item.text}
                      </p>
                      <div className="flex items-center justify-end gap-1 border-t border-[var(--border)] pt-1.5">
                        <button
                          type="button"
                          className="chip min-h-6 px-2 text-[11px]"
                          onClick={() => {
                            void copyText(item.text);
                            setCopiedId(item.id);
                            setTimeout(() => setCopiedId(null), 1400);
                          }}
                        >
                          {copiedId === item.id ? 'Copied ✓' : 'Copy'}
                        </button>
                        <button
                          type="button"
                          className="chip min-h-6 px-2 text-[11px] hover:text-bad"
                          onClick={() => onRemoveScratch(item.id)}
                        >
                          Unpin
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="py-8 text-center text-xs text-muted">
                  Pin messages or code blocks from any reply, or add quick project notes above.
                </p>
              )}
            </div>
          </>
        )}
        </div>
      </aside>
    </>
  );
}
