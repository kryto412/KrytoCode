// More ways to get models: free-option shortcuts, the models.dev catalog and account sign-ins through OpenCode.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { LlmProvider } from '../../lib/llm';
import { errorMessage as message, platform, type Catalog } from '../../lib/platform';
import type { Prefs } from '../../types';
import type { CatalogProvider } from '../../types/ipc';
import Modal from '../Modal';

interface Props {
  prefs: Prefs;
  onPrefs: (prefs: Prefs) => void;
  catalog: Catalog;
  onCatalog: (catalog: Catalog) => void;
  /** The catalog provider whose connect dialog is open. */
  target: LlmProvider | null;
  onTarget: (id: LlmProvider | null) => void;
}

/** What each provider's own pages said on 2026-12-02. */
const SHORTCUTS: { id: LlmProvider; name: string; about: string; keyUrl: string; keyLabel: string }[] = [
  { id: 'md:zai', name: 'Z.AI', about: 'GLM flash models are listed as free', keyUrl: 'https://z.ai/manage-apikey/apikey-list', keyLabel: 'Get key' },
  { id: 'md:cohere', name: 'Cohere', about: 'Free trial key, 1,000 calls a month. Not picked automatically', keyUrl: 'https://dashboard.cohere.com/api-keys', keyLabel: 'Get key' },
];

const ACCOUNTS = [
  { id: 'github-copilot', name: 'GitHub Copilot' },
  { id: 'openai', name: 'ChatGPT (OpenAI)' },
] as const;

const SHOWN = 30;
const counts = (p: CatalogProvider) => `${p.total} ${p.total === 1 ? 'model' : 'models'}${p.free ? ` · ${p.free} free` : ''}`;
const row = 'flex items-center justify-between gap-3 px-3.5 py-2.5 transition-colors hover:bg-raised/40';
const list = 'divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-surface';

export default function CatalogSection({ prefs, onPrefs, catalog, onCatalog, target, onTarget }: Props) {
  const [providers, setProviders] = useState<CatalogProvider[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [query, setQuery] = useState('');
  const [freeOnly, setFreeOnly] = useState(false);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [account, setAccount] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      setProviders(await window.krytocode!.providers.catalog());
    } catch (err) {
      setLoadError(message(err));
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    setKey('');
    setError('');
    if (target && !providers) void load();
  }, [target]); // eslint-disable-line react-hooks/exhaustive-deps

  const connected = (id: LlmProvider) => catalog.keys.includes(id) && !prefs.disabledProviders.includes(id);
  const needle = query.trim().toLowerCase();
  const matches = (providers ?? []).filter((p) => (!freeOnly || p.free) && `${p.name} ${p.id}`.toLowerCase().includes(needle));
  const entry = providers?.find((p) => p.id === target);
  const shortcut = SHORTCUTS.find((s) => s.id === target);
  const keyUrl = shortcut?.keyUrl ?? entry?.docUrl;

  const connect = async (e: FormEvent) => {
    e.preventDefault();
    if (!entry) return;
    setBusy(true);
    setError('');
    try {
      const { verified } = await window.krytocode!.providers.connect(entry.id, key.trim());
      setNotice(verified ? `${entry.name} connected.` : `${entry.name} saved, but the key could not be verified. Send a message to test it.`);
      if (prefs.disabledProviders.includes(entry.id)) onPrefs({ ...prefs, disabledProviders: prefs.disabledProviders.filter((p) => p !== entry.id) });
      onCatalog(await platform.load());
      onTarget(null);
    } catch (err) {
      setError(message(err));
    }
    setBusy(false);
  };

  const signIn = async (id: (typeof ACCOUNTS)[number]['id']) => {
    const result = await window.krytocode!.providers.opencodeLogin(id);
    setAccount(result.ok ? 'Finish signing in in the terminal window, then press Refresh accounts.' : (result.error ?? 'Could not start the sign-in.'));
  };

  const refreshAccounts = async () => {
    setBusy(true);
    setAccount('Restarting OpenCode…');
    try {
      const view = await window.krytocode!.providers.opencodeRefresh();
      onCatalog(await platform.load());
      const own = (view.models.opencode ?? []).filter((m) => m.id.includes('/')).length;
      setAccount(view.errors.opencode ?? `${own} models from your signed-in accounts.`);
    } catch (err) {
      setAccount(message(err));
    }
    setBusy(false);
  };

  return (
    <>
      {notice && (
        <p className="text-xs text-muted" role="status">
          {notice}
        </p>
      )}
      <section className="grid gap-1.5">
        <h4 className="text-xs font-medium text-muted">More free options</h4>
        <div className={list}>
          {SHORTCUTS.filter((s) => !connected(s.id)).map((s) => (
            <div key={s.id} className={row}>
              <div className="min-w-0 flex-1">
                <span className="font-medium text-ink">{s.name}</span>
                <p className="truncate text-xs text-muted">{s.about}</p>
              </div>
              <button type="button" className="btn min-h-7 shrink-0 px-2.5 text-xs" aria-label={`Connect ${s.name}`} onClick={() => onTarget(s.id)}>
                + Connect
              </button>
            </div>
          ))}
        </div>
      </section>

      <section className="grid gap-1.5">
        <h4 className="text-xs font-medium text-muted">Provider catalog (models.dev)</h4>
        {!providers ? (
          <button type="button" className="btn justify-self-start text-xs" onClick={() => void load()} disabled={loading}>
            {loading ? 'Loading…' : 'Browse all providers'}
          </button>
        ) : (
          <>
            <div className="flex items-center gap-2">
              <input type="search" className="field flex-1 text-xs" aria-label="Search the provider catalog" placeholder={`Search ${providers.length} providers…`} value={query} onChange={(e) => setQuery(e.target.value)} />
              <label className="flex shrink-0 items-center gap-1.5 text-xs text-muted">
                <input type="checkbox" checked={freeOnly} onChange={(e) => setFreeOnly(e.target.checked)} />
                Has free models
              </label>
            </div>
            <div className={`${list} max-h-72 overflow-y-auto`}>
              {matches.slice(0, SHOWN).map((p) => (
                <div key={p.id} className={row}>
                  <div className="min-w-0 flex-1">
                    <span className="font-medium text-ink">{p.name}</span>
                    <p className="truncate text-xs text-muted">{counts(p)} · {p.host}</p>
                  </div>
                  <button type="button" className="btn min-h-7 shrink-0 px-2.5 text-xs" aria-label={`${connected(p.id) ? 'Change key for' : 'Connect'} ${p.name}`} onClick={() => onTarget(p.id)}>
                    {connected(p.id) ? 'Change key' : '+ Connect'}
                  </button>
                </div>
              ))}
              {!matches.length && <p className="px-3.5 py-3 text-xs text-muted">No providers match.</p>}
            </div>
            {matches.length > SHOWN && <p className="text-xs text-muted">Showing {SHOWN} of {matches.length}. Search to narrow the list.</p>}
          </>
        )}
        {loadError && <p className="text-xs text-bad">{loadError}</p>}
      </section>

      <section className="grid gap-1.5">
        <h4 className="text-xs font-medium text-muted">Sign in with an account (through OpenCode)</h4>
        <div className="flex flex-wrap items-center gap-2">
          {ACCOUNTS.map((a) => (
            <button key={a.id} type="button" className="btn min-h-7 px-2.5 text-xs" onClick={() => void signIn(a.id)}>
              {a.name}
            </button>
          ))}
          <button type="button" className="btn min-h-7 px-2.5 text-xs" onClick={() => void refreshAccounts()} disabled={busy}>
            Refresh accounts
          </button>
        </div>
        <p className="text-xs text-muted" role="status">
          {account || 'OpenCode holds the sign-in. These models use your subscription and are never picked automatically.'}
        </p>
      </section>

      {target && (
        <Modal title={`Connect ${entry?.name ?? shortcut?.name ?? 'provider'}`} onClose={() => onTarget(null)}>
          <form onSubmit={connect} className="grid gap-3 p-5">
            {entry ? (
              <p className="text-xs text-muted">
                {counts(entry)}. Your key is saved encrypted and sent only to <span className="font-mono text-ink">{entry.host}</span>. Prices come from models.dev; check the provider's own page.
              </p>
            ) : (
              <p className="text-xs text-muted">{loading ? 'Loading the catalog…' : loadError || 'This provider is not in the catalog.'}</p>
            )}
            <label className="grid gap-1 text-xs font-medium">
              <span className="flex items-center justify-between">
                <span>API Key</span>
                {keyUrl && (
                  <a href={keyUrl} target="_blank" rel="noreferrer" className="font-normal text-accent underline-offset-2 hover:underline">
                    {shortcut?.keyLabel ?? 'Provider docs'} ↗
                  </a>
                )}
              </span>
              <input type="password" className="field font-normal" autoFocus data-autofocus autoComplete="off" placeholder="Paste API key…" value={key} onChange={(e) => setKey(e.target.value)} required />
            </label>
            {error && <p className="text-xs text-bad">{error}</p>}
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" className="btn text-xs" onClick={() => onTarget(null)}>
                Cancel
              </button>
              <button type="submit" className="btn bg-raised text-xs" disabled={busy || !entry}>
                {busy ? 'Testing…' : 'Save & Test'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
