import { useEffect, useRef, useState } from 'react';
import { DEFAULT_PREFS } from '../data';
import { defaultModel } from '../lib/roles';
import { platform, type Catalog } from '../lib/platform';
import { themeOf } from '../lib/themes';
import { useStored } from '../storage';
import type { Model } from '../types';
import Icon from './Icon';

export default function QuickAsk() {
  const [prefs] = useStored('kryto.prefs', DEFAULT_PREFS);
  const [catalog, setCatalog] = useState<Catalog>({ models: [], errors: {}, keys: [] });
  const [prompt, setPrompt] = useState('');
  const [submittedPrompt, setSubmittedPrompt] = useState('');
  const [reply, setReply] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    Object.assign(document.documentElement.dataset, { palette: themeOf(prefs.theme).id, theme: themeOf(prefs.theme).light ? 'light' : 'dark' });
    document.body.style.background = 'transparent';
    const off = platform.subscribe(setCatalog);
    void platform.load().then(setCatalog, () => {});
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        abortRef.current?.abort();
        void window.krytocode?.quickAsk.hide();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      off();
      window.removeEventListener('keydown', onKey);
    };
  }, [prefs.theme]);

  const models: Model[] = catalog.models
    .filter((m) => !prefs.disabledProviders.includes(m.provider))
    .map((m) => ({
      id: `${m.provider}:${m.id}`,
      modelId: m.id,
      name: m.name,
      provider: m.provider,
      tier: m.local ? 'local' : m.free ? 'free' : 'paid',
      health: catalog.health?.[`${m.provider}:${m.id}`],
    }));
  // The main window writes this mark, so read it fresh: this window stays open in the background.
  const stayLocal = localStorage.getItem('kryto.stayLocal') === 'true';
  const model = defaultModel('easy', models, stayLocal);

  const ask = async () => {
    const q = prompt.trim();
    if (!q || streaming) return;
    setError('');
    setReply('');
    setSubmittedPrompt(q);
    if (!model) {
      setError(stayLocal ? 'Your local model is not running. Start it, or choose another model in KrytoCode.' : 'No model connected. Open KrytoCode Settings → Models to add a free key.');
      return;
    }
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setStreaming(true);
    try {
      await platform.chat(
        {
          provider: model.provider,
          modelId: model.modelId,
          system: 'Be concise, direct, and helpful.',
          messages: [{ role: 'user', content: q }],
        },
        (delta) => setReply((r) => r + delta),
        ctrl.signal,
      );
    } catch (err) {
      if (!ctrl.signal.aborted) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setStreaming(false);
      abortRef.current = null;
    }
  };

  const openInMain = () => {
    abortRef.current?.abort();
    void window.krytocode?.quickAsk.openInMain({
      prompt: submittedPrompt || prompt.trim(),
      reply: reply || error,
      modelName: model?.name,
    });
    setPrompt('');
    setSubmittedPrompt('');
    setReply('');
    setError('');
  };

  return (
    <div className="flex h-full w-full items-start justify-center p-3">
      <div className="animate-pop flex max-h-full w-full flex-col overflow-hidden rounded-3xl border border-line-strong bg-surface/90 shadow-2xl backdrop-blur-xl">
        <div className="flex items-center gap-2 border-b border-[var(--border)] px-3.5 py-2.5">
          <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-md bg-accent text-xs font-semibold text-accent-ink">
            K
          </span>
          <input
            ref={inputRef}
            type="text"
            autoFocus
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void ask()}
            placeholder="Ask KrytoCode anything… (Enter to ask, Esc to dismiss)"
            className="w-full bg-transparent text-sm text-ink outline-none"
          />
          {streaming ? (
            <button
              type="button"
              aria-label="Stop"
              onClick={() => abortRef.current?.abort()}
              className="grid size-7 shrink-0 place-items-center rounded-full bg-accent text-accent-ink"
            >
              <Icon name="stop" size={12} />
            </button>
          ) : (
            <button
              type="button"
              aria-label="Ask"
              disabled={!prompt.trim()}
              onClick={() => void ask()}
              className="grid size-7 shrink-0 place-items-center rounded-full bg-accent text-accent-ink disabled:opacity-30"
            >
              <Icon name="send" size={14} />
            </button>
          )}
        </div>

        {(reply || error || streaming) && (
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 text-sm leading-relaxed break-words whitespace-pre-wrap">
            {error ? (
              <p className="text-bad">{error}</p>
            ) : reply ? (
              <p className="text-ink">{reply}</p>
            ) : (
              <p className="text-muted">Thinking…</p>
            )}
          </div>
        )}

        <footer className="flex items-center justify-between gap-2 border-t border-[var(--border)] bg-sidebar/80 px-3.5 py-2 text-xs text-muted">
          <span className="truncate">{model ? `${model.name}` : 'No model synced'}</span>
          <div className="flex items-center gap-2">
            <button type="button" className="chip text-xs" onClick={() => void window.krytocode?.quickAsk.hide()}>
              Esc to close
            </button>
            {(reply || submittedPrompt) && (
              <button type="button" className="btn min-h-7 bg-raised px-2.5 text-xs" onClick={openInMain}>
                Open in KrytoCode
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}
