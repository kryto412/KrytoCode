import { useState } from 'react';
import type { LlmProvider } from '../../lib/llm';
import { platform, PROVIDER_NAMES, type Catalog } from '../../lib/platform';
import type { ModelCheckResult } from '../../types/ipc';
import { HealthDot } from '../composer/ModelList';
import Switch from '../Switch';
import type { PaneProps } from './SettingsModal';

interface Props extends PaneProps {
  catalog: Catalog;
  onCatalog: (catalog: Catalog) => void;
}

export default function ModelsPane({ prefs, onPrefs, catalog, onCatalog }: Props) {
  const [query, setQuery] = useState('');
  const [filterProvider, setFilterProvider] = useState<LlmProvider | 'all'>('all');
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [results, setResults] = useState<Record<string, ModelCheckResult>>({});
  const [includePaid, setIncludePaid] = useState(false);
  const [checkError, setCheckError] = useState('');
  const api = window.krytocode?.models;

  const hiddenSet = new Set(prefs.hiddenModelIds ?? []);
  const connectedProviders = [...new Set(catalog.models.map((m) => m.provider))].filter(
    (p) => !prefs.disabledProviders.includes(p),
  );

  const needle = query.trim().toLowerCase();
  const shownProviders = connectedProviders.filter((p) => filterProvider === 'all' || p === filterProvider);

  const setModelVisible = (fullId: string, visible: boolean) => {
    const next = visible
      ? (prefs.hiddenModelIds ?? []).filter((id) => id !== fullId)
      : [...new Set([...(prefs.hiddenModelIds ?? []), fullId])];
    onPrefs({ ...prefs, hiddenModelIds: next });
  };

  const setProviderAll = (provider: LlmProvider, visible: boolean) => {
    const ids = catalog.models.filter((m) => m.provider === provider).map((m) => `${provider}:${m.id}`);
    const idSet = new Set(ids);
    const next = visible
      ? (prefs.hiddenModelIds ?? []).filter((id) => !idSet.has(id))
      : [...new Set([...(prefs.hiddenModelIds ?? []), ...ids])];
    onPrefs({ ...prefs, hiddenModelIds: next });
  };

  // Every model the user has switched on; paid ones only when asked, since each check uses a few tokens.
  const toCheck = catalog.models.filter(
    (m) => !prefs.disabledProviders.includes(m.provider) && !hiddenSet.has(`${m.provider}:${m.id}`) && (m.free || m.local || includePaid),
  );

  const checkAll = async () => {
    if (!api?.check || checking) return;
    setChecking(true);
    setCheckError('');
    setResults({});
    setProgress({ done: 0, total: toCheck.length });
    const off = api.onCheckProgress(({ done, total, result }) => {
      setProgress({ done, total });
      setResults((all) => ({ ...all, [`${result.provider}:${result.modelId}`]: result }));
    });
    try {
      const list = await api.check(toCheck.map((m) => ({ provider: m.provider, modelId: m.id })));
      setResults(Object.fromEntries(list.map((r) => [`${r.provider}:${r.modelId}`, r])));
    } catch (error) {
      setCheckError(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error));
    } finally {
      off();
      setChecking(false);
    }
  };

  const checked = Object.values(results);
  const working = checked.filter((r) => r.ok).length;
  const failed = checked.filter((r) => !r.ok && !r.busy && r.error !== 'Cancelled').length;
  const busyCount = checked.filter((r) => !r.ok && r.busy).length;

  const syncModels = async () => {
    setBusy(true);
    try {
      onCatalog(await platform.refresh());
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-4">
      <header className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-medium text-ink">Models</h3>
          <p className="text-xs text-muted">Choose which models appear in your picker</p>
        </div>
        <button type="button" className="btn min-h-7 px-2.5 text-xs" onClick={syncModels} disabled={busy}>
          {busy ? 'Syncing…' : 'Sync models'}
        </button>
      </header>

      <section className="grid gap-3 rounded-xl border border-[var(--border)] bg-surface p-3.5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h4 className="text-xs font-medium text-ink">Model roles</h4>
            <p className="text-xs text-muted">Thinker handles Plan, Architect and Conductor. Coder handles everything else. An agent pinned to its own model keeps it.</p>
          </div>
          <button
            type="button"
            className="btn min-h-7 px-2.5 text-xs"
            onClick={() => onPrefs({ ...prefs, hardModelId: '', easyModelId: '', hardName: '', easyName: '' })}
          >
            Reset
          </button>
        </div>
        {(
          [
            ['hard', 'Thinker', 'Hard jobs: thinking and planning', 'hardModelId', 'hardName'],
            ['easy', 'Coder', 'Easy jobs: writing code and quick questions', 'easyModelId', 'easyName'],
          ] as const
        ).map(([role, fallback, about, modelKey, nameKey]) => (
          <div key={role} className="grid gap-1.5">
            <div className="flex items-center gap-2">
              <input
                className="field w-32 text-xs"
                aria-label={`Name for the ${role} role`}
                placeholder={fallback}
                maxLength={24}
                value={prefs[nameKey] ?? ''}
                onChange={(e) => onPrefs({ ...prefs, [nameKey]: e.target.value })}
              />
              <select
                className="field min-w-0 flex-1 text-xs"
                aria-label={`Model for ${prefs[nameKey] || fallback}`}
                value={prefs[modelKey] ?? ''}
                onChange={(e) => onPrefs({ ...prefs, [modelKey]: e.target.value })}
              >
                <option value="">Auto: local model if you have one, else {role === 'hard' ? 'the best free one' : 'a fast free one'}</option>
                {catalog.models
                  .filter((m) => !prefs.disabledProviders.includes(m.provider))
                  .map((m) => (
                    <option key={`${m.provider}:${m.id}`} value={`${m.provider}:${m.id}`}>
                      {m.name} · {PROVIDER_NAMES[m.provider]}
                      {m.free ? ' (free)' : m.local ? ' (local)' : ''}
                    </option>
                  ))}
              </select>
            </div>
            <p className="text-[11px] text-muted">{about}</p>
          </div>
        ))}
      </section>

      {api?.check && (
        <section className="grid gap-3 rounded-xl border border-[var(--border)] bg-surface p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h4 className="text-xs font-medium text-ink">Check which models work</h4>
              <p className="text-xs text-muted">
                Sends one short message to each model. The ones that fail leave the picker and are tried again after a few hours.
              </p>
            </div>
            {checking ? (
              <button type="button" className="chip min-h-7 shrink-0 px-2.5 text-xs" onClick={() => void api.cancelCheck()}>
                Stop
              </button>
            ) : (
              <button type="button" className="btn min-h-7 shrink-0 px-2.5 text-xs" onClick={() => void checkAll()} disabled={!toCheck.length}>
                Check {toCheck.length} models
              </button>
            )}
          </div>
          {progress && (
            <div className="grid gap-1.5">
              <div className="h-1 overflow-hidden rounded-full bg-raised" role="progressbar" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}>
                <div className="h-full bg-accent transition-[width] duration-200" style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} />
              </div>
              <p role="status" className="text-xs text-muted tabular-nums">
                {checking ? `Checked ${progress.done} of ${progress.total}` : `${working} work, ${failed} failed${busyCount ? `, ${busyCount} busy (rate-limited; back in a few minutes)` : ''}${failed || busyCount ? '. Those left the picker for now' : ''}`}
              </p>
            </div>
          )}
          {checkError && <p className="text-xs text-bad">{checkError}</p>}
          <div className="grid gap-1 divide-y divide-[var(--border)]">
            <Switch label="Include paid models" about="Each check uses a few tokens on your own key." checked={includePaid} onChange={setIncludePaid} />
            <Switch
              label="Show resting models in the picker"
              about="Models that failed a check or recent replies stay hidden until their rest ends."
              checked={prefs.showRestingModels}
              onChange={(v) => onPrefs({ ...prefs, showRestingModels: v })}
            />
          </div>
        </section>
      )}

      <div className="grid gap-2">
        <input
          type="search"
          className="field text-xs"
          aria-label="Filter models"
          placeholder="Search connected models…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {connectedProviders.length > 1 && (
          <div className="flex flex-wrap gap-1">
            <button
              type="button"
              aria-pressed={filterProvider === 'all'}
              onClick={() => setFilterProvider('all')}
              className="min-h-7 rounded-md px-2.5 text-xs text-muted hover:bg-raised hover:text-ink aria-pressed:bg-raised aria-pressed:text-ink"
            >
              All
            </button>
            {connectedProviders.map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={filterProvider === p}
                onClick={() => setFilterProvider(p)}
                className="min-h-7 rounded-md px-2.5 text-xs text-muted hover:bg-raised hover:text-ink aria-pressed:bg-raised aria-pressed:text-ink"
              >
                {PROVIDER_NAMES[p]}
              </button>
            ))}
          </div>
        )}
      </div>

      {shownProviders.map((provider) => {
        const allForProvider = catalog.models.filter((m) => m.provider === provider);
        const filtered = needle
          ? allForProvider.filter((m) => `${m.name} ${m.id}`.toLowerCase().includes(needle))
          : allForProvider;
        if (!filtered.length) return null;
        const visibleCount = allForProvider.filter((m) => !hiddenSet.has(`${provider}:${m.id}`)).length;

        return (
          <section key={provider} className="overflow-hidden rounded-xl border border-[var(--border)] bg-surface">
            <header className="flex items-center justify-between gap-2 border-b border-[var(--border)] bg-sidebar/60 px-3.5 py-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-ink">{PROVIDER_NAMES[provider]}</span>
                <span className="text-[11px] text-muted">
                  {visibleCount}/{allForProvider.length}
                </span>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <button type="button" className="text-muted hover:text-ink" onClick={() => setProviderAll(provider, true)}>
                  Enable all
                </button>
                <span className="text-muted/40">·</span>
                <button type="button" className="text-muted hover:text-ink" onClick={() => setProviderAll(provider, false)}>
                  Hide all
                </button>
              </div>
            </header>
            <ul className="divide-y divide-[var(--border)]">
              {filtered.map((m) => {
                const fullId = `${provider}:${m.id}`;
                const visible = !hiddenSet.has(fullId);
                const result = results[fullId];
                return (
                  <li key={fullId} className="flex items-center justify-between gap-3 px-3.5 py-2 transition-colors hover:bg-raised/40">
                    <div className="flex min-w-0 items-center gap-2">
                      <HealthDot health={catalog.health?.[fullId]} />
                      <span className={`truncate text-xs font-medium ${visible ? 'text-ink' : 'text-muted line-through'}`}>{m.name}</span>
                      {(m.free || m.local) && (
                        <span className="shrink-0 rounded bg-good/15 px-1.5 py-0.5 text-[11px] font-medium text-good">
                          {m.local ? 'Local' : 'Free'}
                        </span>
                      )}
                      {result && (
                        <span title={result.error} className={`truncate text-[11px] tabular-nums ${result.ok ? 'text-good' : result.busy ? 'text-warn' : 'text-bad'}`}>
                          {result.ok ? `Works · ${(result.ms / 1000).toFixed(1)}s` : result.busy ? 'Busy, try later' : result.error}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={visible}
                      aria-label={`Toggle ${m.name}`}
                      onClick={() => setModelVisible(fullId, !visible)}
                      className={`relative h-5 w-9 shrink-0 rounded-full border transition-colors duration-150 ${
                        visible ? 'border-accent bg-accent' : 'border-line-strong bg-raised'
                      }`}
                    >
                      <span
                        className={`block size-3.5 rounded-full transition-transform duration-150 ${
                          visible ? 'translate-x-4 bg-accent-ink' : 'translate-x-0.5 bg-muted'
                        }`}
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}

      {!connectedProviders.length && (
        <div className="rounded-xl border border-[var(--border)] bg-surface px-4 py-6 text-center text-xs text-muted">
          No connected providers yet. Open the <strong className="text-ink">Providers</strong> tab to connect one.
        </div>
      )}
    </div>
  );
}
