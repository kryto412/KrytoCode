import { useEffect, useState, type FormEvent } from 'react';
import type { LlmProvider } from '../../lib/llm';
import { errorMessage, platform, PROVIDER_NAMES, type Catalog } from '../../lib/platform';
import type { DownloadProgress, HfModelResult, LocalRuntimeStatus, RamFit } from '../../types/ipc';
import Icon from '../Icon';
import Modal from '../Modal';
import Menu from '../composer/Menu';
import CatalogSection from './CatalogSection';
import type { PaneProps } from './SettingsModal';

interface Props extends PaneProps {
  catalog: Catalog;
  onCatalog: (catalog: Catalog) => void;
}

interface ProviderMeta {
  id: LlmProvider;
  name: string;
  about: string;
  badge: 'Free' | 'API key' | 'Local';
  keyUrl?: string;
  keyLabel?: string;
}

const PROVIDERS: ProviderMeta[] = [
  { id: 'kilo', name: 'Kilo', about: 'No key needed, 200 requests an hour. Free models may log prompts: no secrets', badge: 'Free' },
  { id: 'pollinations', name: 'Pollinations', about: 'No key needed, rate limited. Prompts leave this computer: no secrets', badge: 'Free' },
  { id: 'ovh', name: 'OVHcloud', about: 'No key needed, only about 2 requests a minute. Prompts leave this computer', badge: 'Free' },
  { id: 'opencode', name: 'OpenCode', about: 'Free models and signed-in accounts, through OpenCode on this computer', badge: 'Free' },
  { id: 'openrouter', name: 'OpenRouter', about: 'Unified gateway with free community models', badge: 'Free', keyUrl: 'https://openrouter.ai/keys', keyLabel: 'Get Free Key (No Card)' },
  { id: 'nvidia', name: 'NVIDIA NIM', about: 'Free DeepSeek V4 / R1 & Nemotron endpoints', badge: 'Free', keyUrl: 'https://build.nvidia.com/explore/discover', keyLabel: 'Get Free Key (No Card)' },
  { id: 'google', name: 'Google AI Studio', about: 'Gemini models with generous free tier', badge: 'Free', keyUrl: 'https://aistudio.google.com/apikey', keyLabel: 'Get Free Key (No Card)' },
  { id: 'groq', name: 'GroqCloud', about: 'Ultra-fast LPU inference for Llama & Qwen', badge: 'Free', keyUrl: 'https://console.groq.com/keys', keyLabel: 'Get Free Key (No Card)' },
  { id: 'mistral', name: 'Mistral', about: 'Mistral & Codestral free-tier models', badge: 'Free', keyUrl: 'https://console.mistral.ai/api-keys', keyLabel: 'Get Free Key (No Card)' },
  { id: 'anthropic', name: 'Anthropic', about: 'Claude Sonnet, Opus & Haiku via API key', badge: 'API key', keyUrl: 'https://console.anthropic.com/settings/keys', keyLabel: 'Get API Key' },
  { id: 'openai', name: 'OpenAI', about: 'GPT & o-series reasoning models', badge: 'API key', keyUrl: 'https://platform.openai.com/api-keys', keyLabel: 'Get API Key' },
  { id: 'deepseek', name: 'DeepSeek', about: 'DeepSeek V3 & R1 direct API', badge: 'API key', keyUrl: 'https://platform.deepseek.com/api_keys', keyLabel: 'Get API Key' },
  { id: 'xai', name: 'xAI (Grok)', about: 'Grok models via xAI API', badge: 'API key', keyUrl: 'https://console.x.ai/', keyLabel: 'Get API Key' },
  { id: 'lmstudio', name: 'LM Studio', about: 'Detected automatically while its local server is running', badge: 'Local' },
  { id: 'ollama', name: 'Local Ollama / Hugging Face', about: 'Download GGUF models or connect local Ollama', badge: 'Local' },
];

/** These need no key: connecting only means switching them on and looking for them. */
const KEYLESS: LlmProvider[] = ['lmstudio', 'opencode', 'kilo', 'pollinations', 'ovh'];

const FIT_BADGE: Record<RamFit, string> = {
  'Fits comfortably': 'bg-good/15 text-good',
  'Tight fit': 'bg-warn/15 text-warn',
  'Too large': 'bg-bad/15 text-bad',
};

function fmtBytes(bytes: number): string {
  if (!bytes) return 'Unknown size';
  const gib = bytes / 1024 ** 3;
  return gib >= 1 ? `${gib.toFixed(2)} GB` : `${(bytes / 1024 ** 2).toFixed(0)} MB`;
}

export default function ProvidersPane({ prefs, onPrefs, catalog, onCatalog }: Props) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [connectTarget, setConnectTarget] = useState<LlmProvider | 'new-custom' | null>(null);
  const [keyDraft, setKeyDraft] = useState('');
  const [catalogTarget, setCatalogTarget] = useState<LlmProvider | null>(null);
  const [modalError, setModalError] = useState('');
  const [confirming, setConfirming] = useState<ProviderMeta | null>(null);
  const [removeKey, setRemoveKey] = useState(false);

  // Custom provider modal fields
  const [customName, setCustomName] = useState('');
  const [customUrl, setCustomUrl] = useState('');
  const [customModelId, setCustomModelId] = useState('');

  // Local AI Hub (Hugging Face GGUF) state
  const [hfQuery, setHfQuery] = useState('qwen2.5-coder gguf');
  const [hfResults, setHfResults] = useState<HfModelResult[]>([]);
  const [hfBusy, setHfBusy] = useState(false);
  const [localStatus, setLocalStatus] = useState<LocalRuntimeStatus | null>(null);
  const [downloads, setDownloads] = useState<Record<string, DownloadProgress>>({});
  const [runtimePromptUrl, setRuntimePromptUrl] = useState<string | null>(null);

  useEffect(() => {
    const api = window.krytocode;
    if (!api?.local) return;
    void api.local.status().then(setLocalStatus, () => {});
    return api.local.onProgress((p) => {
      setDownloads((prev) => ({ ...prev, [p.filename]: p }));
      if (p.status === 'done' || p.status === 'cancelled' || p.status === 'error') {
        void api.local.status().then(setLocalStatus, () => {});
      }
    });
  }, []);

  const isConnected = (id: LlmProvider): boolean => {
    const disabled = prefs.disabledProviders.includes(id);
    if (disabled) return false;
    if (catalog.keys.includes(id)) return true;
    const count = catalog.models.filter((m) => m.provider === id).length;
    if (['openrouter', 'ollama', 'lmstudio', 'llamacpp', 'opencode', 'custom', 'kilo', 'pollinations', 'ovh'].includes(id)) return count > 0;
    return false;
  };

  const connectedList: ProviderMeta[] = [
    ...PROVIDERS.filter((p) => isConnected(p.id)),
    ...(isConnected('llamacpp') ? [{ id: 'llamacpp' as LlmProvider, name: PROVIDER_NAMES.llamacpp, about: 'A model file loaded by KrytoCode', badge: 'Local' as const }] : []),
    ...catalog.keys
      .filter((id) => id.startsWith('md:') && !prefs.disabledProviders.includes(id))
      .map((id) => ({ id, name: PROVIDER_NAMES[id] ?? id.slice(3), about: 'Added from the models.dev catalog', badge: 'API key' as const })),
    ...(isConnected('custom') ? [{ id: 'custom' as LlmProvider, name: PROVIDER_NAMES.custom, about: 'Custom OpenAI-compatible endpoint', badge: 'API key' as const }] : []),
  ];
  const popularList = PROVIDERS.filter((p) => !isConnected(p.id));

  const syncAll = async () => {
    setBusy(true);
    setStatus('Syncing…');
    try {
      const next = await platform.refresh();
      onCatalog(next);
      const failed = (Object.keys(next.errors) as LlmProvider[]).filter((id) => !prefs.disabledProviders.includes(id));
      setStatus(`${next.models.length} models synced${failed.length ? `. Failed: ${failed.map((id) => PROVIDER_NAMES[id] ?? id).join(', ')}` : ''}`);
    } catch (err) {
      setStatus(errorMessage(err));
    }
    setBusy(false);
  };

  const enable = (id: LlmProvider) => {
    if (prefs.disabledProviders.includes(id)) onPrefs({ ...prefs, disabledProviders: prefs.disabledProviders.filter((p) => p !== id) });
  };

  const reconnect = async (id: LlmProvider) => {
    const name = PROVIDER_NAMES[id];
    enable(id);
    setBusy(true);
    setStatus(`Looking for ${name}…`);
    try {
      const next = await platform.refresh();
      onCatalog(next);
      const count = next.models.filter((m) => m.provider === id).length;
      setStatus(count ? `${name}: ${count} ${count === 1 ? 'model' : 'models'}` : (next.errors[id] ?? `${name} was not found. Start it, then press Sync all.`));
    } catch (err) {
      setStatus(errorMessage(err));
    }
    setBusy(false);
  };

  /** Switching off is reversible; deleting a saved key is not, so that asks first. */
  const disconnect = async (meta: ProviderMeta) => {
    if (catalog.keys.includes(meta.id)) return setConfirming(meta);
    if (meta.id === 'llamacpp') {
      await window.krytocode?.local.unload();
      return onCatalog(await platform.load());
    }
    onPrefs({ ...prefs, disabledProviders: [...new Set([...prefs.disabledProviders, meta.id])] });
  };

  const deleteAndDisconnect = async () => {
    if (!confirming) return;
    setBusy(true);
    try {
      onCatalog(await platform.deleteKey(confirming.id));
      setStatus(`${confirming.name} disconnected`);
    } catch (err) {
      setStatus(errorMessage(err));
    }
    setConfirming(null);
    setBusy(false);
  };

  const openConnect = (target: LlmProvider | 'new-custom') => {
    if (target.startsWith('md:')) return setCatalogTarget(target as LlmProvider);
    if (target !== 'new-custom' && KEYLESS.includes(target)) return void reconnect(target);
    if (target === 'llamacpp') target = 'ollama';
    if (target === 'ollama') enable('ollama');
    setModalError('');
    setKeyDraft('');
    setRemoveKey(false);
    setRuntimePromptUrl(null);
    if (target === 'new-custom') {
      setCustomName('');
      setCustomUrl('');
      setCustomModelId('');
    } else if (target === 'custom') {
      if (window.krytocode?.config) {
        void window.krytocode.config.get().then((cfg) => {
          setCustomName(cfg.customProvider?.name ?? '');
          setCustomUrl(cfg.customProvider?.baseUrl ?? cfg.baseUrls.custom ?? '');
          setCustomModelId(cfg.customProvider?.modelId ?? '');
        });
      } else {
        try {
          const saved = JSON.parse(localStorage.getItem('kryto.customProvider') ?? 'null');
          setCustomName(saved?.name ?? '');
          setCustomUrl(saved?.baseUrl ?? '');
          setCustomModelId(saved?.modelId ?? '');
        } catch {
          // ignore
        }
      }
    }
    setConnectTarget(target);
  };

  const saveKeyConnect = async (e: FormEvent) => {
    e.preventDefault();
    if (!connectTarget || connectTarget === 'ollama') return;
    setBusy(true);
    setModalError('');
    try {
      let next: Catalog & { verified?: boolean };
      if (connectTarget === 'new-custom' || connectTarget === 'custom') {
        next = await platform.setCustomProvider({
          name: customName.trim() || 'Custom Provider',
          baseUrl: customUrl.trim(),
          modelId: customModelId.trim() || undefined,
          key: keyDraft.trim() || undefined,
          removeKey,
        });
      } else {
        next = await platform.setKey(connectTarget, keyDraft.trim());
      }
      onCatalog(next);
      const targetId = connectTarget === 'new-custom' ? 'custom' : connectTarget;
      if (next.errors[targetId]) {
        setModalError(next.errors[targetId]!);
      } else {
        enable(targetId);
        setStatus(next.verified === false ? 'Saved, but the endpoint could not be verified. Send a message to test it.' : `${PROVIDER_NAMES[targetId]} connected`);
        setConnectTarget(null);
      }
    } catch (err) {
      setModalError(errorMessage(err));
    }
    setBusy(false);
  };

  const runHfSearch = async (query: string) => {
    if (!query.trim()) return;
    setHfBusy(true);
    setModalError('');
    try {
      if (window.krytocode?.local) {
        setHfResults(await window.krytocode.local.searchHf(query.trim()));
      } else {
        const res = await fetch(`https://huggingface.co/api/models?search=${encodeURIComponent(query.trim())}&filter=gguf&sort=downloads&direction=-1&limit=15`);
        if (!res.ok) throw new Error(`Hugging Face returned HTTP ${res.status}`);
        const list = (await res.json()) as { id?: string; downloads?: number; likes?: number }[];
        setHfResults(list.filter((m) => m.id).map((m) => ({ id: m.id!, downloads: m.downloads ?? 0, likes: m.likes ?? 0, files: [] })));
      }
    } catch (err) {
      setModalError(err instanceof Error ? err.message : String(err));
    }
    setHfBusy(false);
  };

  const loadLocal = async (filename: string) => {
    if (!window.krytocode?.local) return;
    setRuntimePromptUrl(null);
    setModalError('');
    const res = await window.krytocode.local.load(filename);
    if (res.ok) {
      setLocalStatus(await window.krytocode.local.status());
      onCatalog(await platform.load());
    } else if (res.needsRuntime && res.downloadUrl) {
      setRuntimePromptUrl(res.downloadUrl);
      setModalError(res.error ?? 'No local runtime found.');
    } else {
      setModalError(res.error ?? 'Failed to load model.');
    }
  };

  const activeMeta = connectTarget && connectTarget !== 'new-custom' ? PROVIDERS.find((p) => p.id === connectTarget) : null;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <header className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-medium text-ink">Providers</h3>
          <p className="text-xs text-muted">Connect and manage model providers</p>
        </div>
        <div className="flex items-center gap-2">
          <span role="status" className="text-xs text-muted">{status}</span>
          <button type="button" className="btn min-h-7 px-2.5 text-xs" onClick={syncAll} disabled={busy}>
            Sync all
          </button>
        </div>
      </header>

      <section className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
        <h4 className="text-xs font-medium text-muted">Connected providers</h4>
        <div className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-surface">
          {connectedList.map((p) => {
            const count = catalog.models.filter((m) => m.provider === p.id).length;
            const err = catalog.errors[p.id];
            return (
              <div key={p.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 transition-colors hover:bg-raised/40">
                <div className="min-w-0 flex-1">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className={`size-2 shrink-0 rounded-full ${err ? 'bg-bad' : 'bg-good'}`} />
                  <span className="truncate font-medium text-ink">{p.name}</span>
                  <span className="shrink-0 rounded bg-sidebar px-1.5 py-0.5 text-[11px] text-muted">
                    {catalog.keys.includes(p.id) ? 'API key' : p.badge}
                  </span>
                  <span className="shrink-0 text-xs text-muted">{count} {count === 1 ? 'model' : 'models'}</span>
                </div>
                {err && <p className="mt-1 text-xs text-bad [overflow-wrap:anywhere]">{errorMessage(err)}</p>}
                </div>
                <Menu
                  label={`Actions for ${p.name}`}
                  triggerClass="icon-btn size-7"
                  up={false}
                  align="right"
                  width="w-40"
                  trigger={<Icon name="more" size={15} />}
                >
                  {(close) => (
                    <>
                      <button
                        type="button"
                        className="menu-item text-xs"
                        onClick={() => {
                          close();
                          openConnect(p.id);
                        }}
                      >
                        {p.id === 'ollama' || p.id === 'llamacpp' ? 'Manage Local AI' : KEYLESS.includes(p.id) ? 'Check connection' : 'Edit key'}
                      </button>
                      <button
                        type="button"
                        className="menu-item text-xs"
                        onClick={() => {
                          close();
                          void syncAll();
                        }}
                      >
                        Sync models
                      </button>
                      <button
                        type="button"
                        className="menu-item text-xs text-bad"
                        onClick={() => {
                          close();
                          void disconnect(p);
                        }}
                      >
                        Disconnect
                      </button>
                    </>
                  )}
                </Menu>
              </div>
            );
          })}
          {!connectedList.length && <p className="px-3.5 py-3 text-xs text-muted">No providers connected yet.</p>}
        </div>
      </section>

      <section className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
        <h4 className="text-xs font-medium text-muted">Popular providers</h4>
        <div className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-surface">
          {popularList.map((p) => (
            <div key={p.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 transition-colors hover:bg-raised/40">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-ink">{p.name}</span>
                  <span className="rounded bg-sidebar px-1.5 py-0.5 text-[11px] text-muted">{p.badge}</span>
                </div>
                <p className="truncate text-xs text-muted">{p.about}</p>
              </div>
              <button type="button" className="btn min-h-7 shrink-0 px-2.5 text-xs" aria-label={`Connect ${p.name}`} onClick={() => openConnect(p.id)} disabled={busy && KEYLESS.includes(p.id)}>
                + Connect
              </button>
            </div>
          ))}
        </div>
      </section>

      {window.krytocode?.providers && (
        <CatalogSection prefs={prefs} onPrefs={onPrefs} catalog={catalog} onCatalog={onCatalog} target={catalogTarget} onTarget={setCatalogTarget} />
      )}

      <button
        type="button"
        onClick={() => openConnect('new-custom')}
        className="flex items-center justify-between rounded-xl border border-[var(--border)] bg-surface px-3.5 py-2.5 text-left text-xs font-medium text-muted transition-colors hover:bg-raised/40 hover:text-ink"
      >
        <span>+ Add custom provider</span>
        <span>OpenAI-compatible API</span>
      </button>

      {connectTarget && connectTarget !== 'ollama' && (
        <Modal
          title={connectTarget === 'new-custom' ? 'Add custom provider' : `Connect ${activeMeta?.name ?? 'Provider'}`}
          onClose={() => setConnectTarget(null)}
        >
          <form onSubmit={saveKeyConnect} className="grid gap-3 p-5">
            {activeMeta && <p className="text-xs text-muted">{activeMeta.about}</p>}
            {(connectTarget === 'new-custom' || connectTarget === 'custom') && (
              <>
                <label className="grid gap-1 text-xs font-medium">
                  Provider Name
                  <input className="field font-normal" placeholder="e.g. Together / Local" value={customName} onChange={(e) => setCustomName(e.target.value)} required />
                </label>
                <label className="grid gap-1 text-xs font-medium">
                  Base URL
                  <input className="field font-normal" placeholder="https://api.example.com/v1" value={customUrl} onChange={(e) => setCustomUrl(e.target.value)} required />
                </label>
                <label className="grid gap-1 text-xs font-medium">
                  Optional Model ID
                  <input className="field font-normal" placeholder="e.g. meta-llama/Llama-3.3-70B" value={customModelId} onChange={(e) => setCustomModelId(e.target.value)} />
                </label>
              </>
            )}
            <label className="grid gap-1 text-xs font-medium">
              <span className="flex items-center justify-between">
                <span>API Key {connectTarget === 'new-custom' || connectTarget === 'custom' ? '(optional)' : ''}</span>
                {activeMeta?.keyUrl && (
                  <a href={activeMeta.keyUrl} target="_blank" rel="noreferrer" className="font-normal text-accent underline-offset-2 hover:underline">
                    {activeMeta.keyLabel ?? 'Get key'} ↗
                  </a>
                )}
              </span>
              <input
                type="password"
                className="field font-normal"
                autoFocus data-autofocus
                autoComplete="off"
                placeholder={connectTarget === 'custom' && catalog.keys.includes('custom') ? 'Leave blank to keep the saved key' : 'Paste API key…'}
                disabled={removeKey}
                value={keyDraft}
                onChange={(e) => setKeyDraft(e.target.value)}
                required={connectTarget !== 'new-custom' && connectTarget !== 'custom'}
              />
            </label>
            {connectTarget === 'custom' && catalog.keys.includes('custom') && (
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={removeKey} onChange={(e) => setRemoveKey(e.target.checked)} />
                Remove the saved key
              </label>
            )}
            {modalError && <p role="alert" className="text-xs text-bad">{modalError}</p>}
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" className="btn text-xs" onClick={() => setConnectTarget(null)}>
                Cancel
              </button>
              <button type="submit" className="btn bg-raised text-xs" disabled={busy}>
                {busy ? 'Testing…' : 'Save & Test'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {confirming && (
        <Modal title={`Disconnect ${confirming.name}?`} onClose={() => setConfirming(null)}>
          <div className="grid gap-3 p-5">
            <p className="text-xs text-muted">
              {confirming.id === 'custom'
                ? 'This deletes the saved API key, name, address and model ID. To use this endpoint again you will need to enter them all.'
                : `This deletes the saved API key. To use ${confirming.name} again you will need to paste a key.`}
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn text-xs" autoFocus data-autofocus onClick={() => setConfirming(null)}>
                Cancel
              </button>
              <button type="button" className="btn text-xs text-bad" onClick={() => void deleteAndDisconnect()} disabled={busy}>
                Delete key and disconnect
              </button>
            </div>
          </div>
        </Modal>
      )}

      {connectTarget === 'ollama' && (
        <Modal title="Local AI (Hugging Face & Ollama)" onClose={() => setConnectTarget(null)} width="max-w-2xl">
          <div className="grid max-h-[75vh] gap-3 overflow-y-auto p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
              <span>
                {localStatus
                  ? `RAM: ${fmtBytes(localStatus.totalRamBytes)} · ${localStatus.modelsDir}`
                  : 'Search Hugging Face GGUF models or start Ollama on port 11434.'}
              </span>
              {localStatus?.loadedFilename && (
                <button
                  type="button"
                  className="btn min-h-7 px-2 text-xs"
                  onClick={async () => {
                    if (window.krytocode?.local) setLocalStatus(await window.krytocode.local.unload());
                  }}
                >
                  Unload {localStatus.loadedFilename}
                </button>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runHfSearch(hfQuery);
              }}
              className="flex gap-2"
            >
              <input
                type="search"
                className="field flex-1"
                placeholder="Search GGUF models (e.g. qwen2.5-coder, deepseek)…"
                value={hfQuery}
                onChange={(e) => setHfQuery(e.target.value)}
              />
              <button type="submit" className="btn text-xs" disabled={hfBusy}>
                {hfBusy ? 'Searching…' : 'Search HF'}
              </button>
            </form>

            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                className="chip min-h-7 border border-[var(--border)] bg-sidebar px-2.5 text-xs"
                onClick={() => {
                  const q = 'DeepSeek-R1-Distill gguf';
                  setHfQuery(q);
                  void runHfSearch(q);
                }}
              >
                DeepSeek R1 Distill (GGUF)
              </button>
            </div>

            {modalError && <p className="text-xs text-bad">{modalError}</p>}
            {runtimePromptUrl && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-xs">
                <span>Loading a file here needs llama.cpp.</span>
                <a href={runtimePromptUrl} target="_blank" rel="noreferrer" className="btn bg-raised text-xs">
                  Download llama.cpp ↗
                </a>
              </div>
            )}

            {localStatus && localStatus.models.length > 0 && (
              <div className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-sidebar">
                {localStatus.models.map((m) => (
                  <div key={m.filename} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                    <span className="min-w-0 flex-1 truncate font-medium">{m.filename}</span>
                    <span className="text-muted">{fmtBytes(m.sizeBytes)}</span>
                    <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${FIT_BADGE[m.fit]}`}>{m.fit}</span>
                    <button type="button" className="btn min-h-7 px-2 text-xs" onClick={() => void loadLocal(m.filename)}>
                      {m.loaded ? 'Loaded' : 'Load'}
                    </button>
                  </div>
                ))}
              </div>
            )}

            {hfResults.length > 0 && (
              <div className="grid gap-2">
                {hfResults.map((repo) => (
                  <div key={repo.id} className="rounded-xl border border-[var(--border)] bg-sidebar p-2.5">
                    <div className="mb-1.5 flex items-center justify-between text-xs">
                      <span className="truncate font-medium">{repo.id}</span>
                      <span className="text-muted">{repo.downloads.toLocaleString()} dl</span>
                    </div>
                    <div className="divide-y divide-[var(--border)]">
                      {repo.files.map((f) => {
                        const dl = downloads[f.filename];
                        const isDl = dl?.status === 'downloading';
                        const pct = dl && dl.totalBytes > 0 ? Math.min(100, Math.round((dl.downloadedBytes / dl.totalBytes) * 100)) : 0;
                        return (
                          <div key={f.filename} className="grid gap-1 py-1.5 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="min-w-0 flex-1 truncate font-mono text-[11px]">{f.filename}</span>
                              <span className="rounded bg-raised px-1.5 py-0.5 text-[11px]">{f.quant}</span>
                              <span className="text-muted">{fmtBytes(f.sizeBytes)}</span>
                              <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${FIT_BADGE[f.fit]}`}>{f.fit}</span>
                              {isDl ? (
                                <button type="button" className="btn min-h-6 px-2 text-[11px]" onClick={() => void window.krytocode?.local.cancelDownload(f.filename)}>
                                  Cancel
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="btn min-h-6 px-2 text-[11px]"
                                  disabled={!window.krytocode?.local}
                                  onClick={() =>
                                    void window.krytocode?.local.download(repo.id, f.filename, f.url).catch((error) =>
                                      setDownloads((prev) => ({ ...prev, [f.filename]: { modelId: repo.id, filename: f.filename, downloadedBytes: 0, totalBytes: 0, speedBps: 0, status: 'error', error: errorMessage(error) } })),
                                    )
                                  }
                                >
                                  {dl?.status === 'error' ? 'Retry' : 'Download'}
                                </button>
                              )}
                            </div>
                            {dl?.status === 'error' && (
                              <p role="alert" className="text-bad [overflow-wrap:anywhere]">
                                {dl.error ?? 'Download failed.'}
                              </p>
                            )}
                            {isDl && dl && (
                              <div className="h-1 overflow-hidden rounded-full bg-raised">
                                <div className="h-full bg-good" style={{ width: `${pct}%` }} />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
