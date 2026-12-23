import type { Prefs, ThemeId } from '../../types';
import { LANGUAGES, tr, type Language } from '../../lib/i18n';
import Select from '../Select';
import Switch from '../Switch';
import type { PaneProps } from './SettingsModal';

const THEMES: { id: ThemeId; name: string }[] = [
  { id: 'obsidian', name: 'Kryto Studio' },
  { id: 'light', name: 'Crisp Light' },
  { id: 'midnight', name: 'Midnight Slate' },
  { id: 'sand', name: 'Warm Sand' },
  { id: 'nord', name: 'Nord Frost' },
  { id: 'rose', name: 'Graphite Rose' },
];
// All dark enough for white text on top.
const ACCENTS = [
  { value: '#2563eb', name: 'Blue' },
  { value: '#7c3aed', name: 'Violet' },
  { value: '#047857', name: 'Green' },
  { value: '#b45309', name: 'Amber' },
  { value: '#be123c', name: 'Rose' },
];

const choice = 'rounded-xl border border-line-strong p-3 text-left hover:bg-raised active:scale-[0.97] aria-checked:border-ink aria-checked:bg-raised';

export default function AppearancePane({ prefs, onPrefs }: PaneProps) {
  const set = <K extends keyof Prefs>(key: K, value: Prefs[K]) => onPrefs({ ...prefs, [key]: value });

  return (
    <div className="grid gap-5">
      <div className="grid gap-2">
        <span className="font-medium">{tr('Language')}</span>
        <Select
          label={tr('Language')}
          className="w-64"
          value={prefs.language ?? 'system'}
          onChange={(v) => set('language', v === 'system' ? undefined : (v as Language))}
          options={[{ value: 'system', label: tr('Same as Windows') }, ...LANGUAGES.map((l) => ({ value: l.id as string, label: l.name }))]}
        />
        <p className="text-sm text-muted">{tr('Settings and some error messages are still in English.')}</p>
      </div>
      <fieldset>
        <legend className="mb-2 font-medium">Theme</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {THEMES.map((t) => (
            <button key={t.id} type="button" role="radio" aria-checked={prefs.theme === t.id} onClick={() => set('theme', t.id)} className={choice}>
              {/* data-palette scopes the tokens, so each swatch shows its own colours. */}
              <span data-palette={t.id} aria-hidden="true" className="mb-2 flex h-12 overflow-hidden rounded-lg border border-line-strong bg-canvas">
                <span className="w-1/4 bg-sidebar" />
                <span className="m-auto h-3 w-1/2 rounded bg-accent" />
              </span>
              <span className="font-medium">{t.name}</span>
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className="mb-2 font-medium">Accent color</legend>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" role="radio" aria-checked={!prefs.accent} onClick={() => set('accent', '')} className="btn aria-checked:bg-raised">
            Theme default
          </button>
          {ACCENTS.map((a) => (
            <button
              key={a.value}
              type="button"
              role="radio"
              aria-label={a.name}
              title={a.name}
              aria-checked={prefs.accent === a.value}
              onClick={() => set('accent', a.value)}
              className="size-7 rounded-full border-2 border-transparent aria-checked:border-ink"
              style={{ background: a.value }}
            />
          ))}
        </div>
      </fieldset>

      <label className="grid gap-1 font-medium">
        Density
        <Select
          className="font-normal"
          value={prefs.density}
          onChange={(v) => set('density', v)}
          options={[
            { value: 'comfortable', label: 'Comfortable' },
            { value: 'compact', label: 'Compact' },
          ]}
        />
      </label>

      <label className="grid gap-1 font-medium">
        Font size
        <Select
          className="font-normal"
          value={prefs.fontSize}
          onChange={(v) => set('fontSize', v)}
          options={[
            { value: 'small', label: 'Small' },
            { value: 'medium', label: 'Medium' },
            { value: 'large', label: 'Large' },
          ]}
        />
      </label>

      <div className="divide-y divide-[var(--border)]">
        <Switch
          label="Show token & quota indicator"
          about="Show the circular token/quota ring in the composer bar."
          checked={prefs.showQuotaIndicator}
          onChange={(v) => set('showQuotaIndicator', v)}
        />
      </div>

      <label className="grid gap-1 font-medium">
        Indicator mode
        <Select
          className="font-normal"
          value={prefs.quotaIndicatorMode}
          onChange={(v) => set('quotaIndicatorMode', v)}
          disabled={!prefs.showQuotaIndicator}
          options={[
            { value: 'auto', label: 'Auto (Quota or Context)' },
            { value: 'tokens', label: 'Tokens Used Only' },
            { value: 'off', label: 'Off' },
          ]}
        />
      </label>
    </div>
  );
}
