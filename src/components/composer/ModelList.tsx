import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { SearchField } from 'glisse';
import { getEffortSpec } from '../../lib/effort';
import { PROVIDER_NAMES } from '../../lib/platform';
import { useStored } from '../../storage';
import type { EffortLevel, Model, Tier } from '../../types';
import { brandOf, cleanName } from '../../lib/brand';
import { BrandMark, TierTag } from '../Brand';
import Icon from '../Icon';
import { msg, tr, trn } from '../../lib/i18n';

const TABS: { id: Tier | 'all' | 'favorites' | 'recent'; label: string }[] = [
  { id: 'all', label: msg('All') },
  { id: 'free', label: msg('Free') },
  { id: 'favorites', label: msg('Favorites') },
  { id: 'recent', label: msg('Recent') },
  { id: 'local', label: msg('Local') },
  { id: 'paid', label: msg('Paid') },
];

const ago = (at: number, now: number) => {
  const min = Math.round((now - at) / 60_000);
  return min < 1 ? tr('just now') : min < 60 ? tr('{min} min ago', { min }) : min < 48 * 60 ? tr('{hours} h ago', { hours: Math.round(min / 60) }) : trn(Math.round(min / 1440), '{n} day ago', '{n} days ago');
};
const until = (at: number, now: number) => {
  const min = Math.max(1, Math.round((at - now) / 60_000));
  return min < 60 ? tr('{min} min', { min }) : tr('{hours} h', { hours: Math.round(min / 60) });
};

/** What a model's recent replies say about it, for the dot and its tooltip. */
export function healthLabel(health: Model['health'], now = Date.now()): { tone: 'good' | 'warn' | 'bad'; text: string } | null {
  if (!health) return null;
  const error = health.lastError ? ` ${tr('Last error: {error}', { error: health.lastError })}` : '';
  const fails = health.fails;
  if (health.status === 'down') {
    const left = health.retryAt ? ` ${tr('It is skipped for {time}.', { time: until(health.retryAt, now) })}` : '';
    return { tone: 'bad', text: `${trn(fails, 'Failed once.', 'Failed {n} times in a row.')}${left} ${tr('You can still pick it.')}${error}` };
  }
  if (health.status === 'flaky') return { tone: 'warn', text: `${trn(fails, 'Failed once.', 'Failed {n} times in a row.')} ${tr('It will be tried again.')}${error}` };
  return { tone: 'good', text: health.okAt ? tr('Answered {when}', { when: ago(health.okAt, now) }) : tr('Working') };
}

export function HealthDot({ health }: { health: Model['health'] }) {
  const label = healthLabel(health);
  if (!label) return null;
  const color = label.tone === 'good' ? 'bg-good' : label.tone === 'warn' ? 'bg-warn' : 'bg-bad';
  return <span role="img" aria-label={label.text} title={label.text} data-health={health?.status} className={`size-2 shrink-0 rounded-full ${color}`} />;
}

interface Props {
  models: Model[];
  selected: string;
  effortByModel: Record<string, EffortLevel>;
  onEffort: (modelId: string, effort: EffortLevel) => void;
  onHideModel?: (modelId: string) => void;
  onPick: (id: string) => void;
}

export default function ModelList({ models, selected, effortByModel, onEffort, onHideModel, onPick }: Props) {
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<Tier | 'all' | 'favorites' | 'recent'>('all');
  const [favorites, setFavorites] = useStored<string[]>('kryto.modelFavorites', []);
  const [recent, setRecent] = useStored<string[]>('kryto.modelRecent', []);
  const [ctxMenu, setCtxMenu] = useState<{ model: Model; x: number; y: number } | null>(null);
  const [menuPos, setMenuPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  const menuRef = useRef<HTMLDivElement>(null);
  const needle = query.trim().toLowerCase();

  const toggleFav = (id: string) =>
    setFavorites(favorites.includes(id) ? favorites.filter((f) => f !== id) : [...favorites, id]);

  const pick = (id: string) => {
    setRecent([id, ...recent.filter((r) => r !== id)].slice(0, 8));
    onPick(id);
  };

  useLayoutEffect(() => {
    if (!ctxMenu || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const pad = 8;
    const left = Math.max(pad, Math.min(ctxMenu.x, window.innerWidth - rect.width - pad));
    const top = Math.max(pad, Math.min(ctxMenu.y, window.innerHeight - rect.height - pad));
    setMenuPos({ left, top });
  }, [ctxMenu]);

  useEffect(() => {
    if (!ctxMenu) return;
    const onDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setCtxMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setCtxMenu(null);
      }
    };
    const close = () => setCtxMenu(null);
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', close);
    };
  }, [ctxMenu]);

  const shown = models.filter((m) => {
    if (!`${m.name} ${m.id} ${PROVIDER_NAMES[m.provider]}`.toLowerCase().includes(needle)) return false;
    if (tab === 'favorites') return favorites.includes(m.id);
    if (tab === 'recent') return recent.includes(m.id);
    if (tab === 'all') return true;
    return m.tier === tab;
  });

  const sorted =
    tab === 'recent'
      ? [...shown].sort((a, b) => recent.indexOf(a.id) - recent.indexOf(b.id))
      : shown;

  const pinnedFavorites = tab === 'all' ? sorted.filter((m) => favorites.includes(m.id)) : [];
  const rest = tab === 'all' ? sorted.filter((m) => !favorites.includes(m.id)) : sorted;
  const providers = [...new Set(rest.map((m) => m.provider))];

  /** A group that is all free (or all local) is tagged once, on its heading. */
  const groupTag = (list: Model[]) => (list.every((m) => m.tier === 'free') ? tr('Free') : list.every((m) => m.tier === 'local') ? tr('Local') : null);

  const renderRow = (m: Model, tagged = false) => {
    const fav = favorites.includes(m.id);
    const activeEffort = effortByModel[m.id];
    return (
      <li
        key={m.id}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setMenuPos({ left: e.clientX, top: e.clientY });
          setCtxMenu({ model: m, x: e.clientX, y: e.clientY });
        }}
        className={`brand-${brandOf(m.provider, m.modelId).id} flex items-center gap-0.5 [contain-intrinsic-size:auto_32px] [content-visibility:auto]`}
      >
        <button type="button" className="menu-item brand-row min-w-0 flex-1" aria-pressed={m.id === selected} onClick={() => pick(m.id)}>
          <span className="brand-tile">
            <BrandMark brand={brandOf(m.provider, m.modelId).mark} size={16} />
          </span>
          <span className="brand-name min-w-0 flex-1 truncate" title={m.name}>{cleanName(m.name)}</span>
          <HealthDot health={m.health} />
          {activeEffort && (
            <span className="shrink-0 rounded bg-sidebar px-1.5 py-0.5 text-[11px] capitalize text-muted">
              {activeEffort === 'deep' ? tr('Deep think') : activeEffort}
            </span>
          )}
          {!tagged && (m.tier === 'local' || (m.tier === 'free' && tab !== 'free')) && <TierTag tier={m.tier} />}
          {m.id === selected && <Icon name="check" />}
        </button>
        <button
          type="button"
          aria-label={fav ? tr('Unfavorite {name}', { name: m.name }) : tr('Favorite {name}', { name: m.name })}
          title={fav ? tr('Remove from favorites') : tr('Add to favorites')}
          onClick={() => toggleFav(m.id)}
          className={`grid size-7 shrink-0 place-items-center rounded-md text-xs hover:bg-raised ${fav ? 'text-warn' : 'text-muted/50 hover:text-ink'}`}
        >
          {fav ? '★' : '☆'}
        </button>
      </li>
    );
  };

  return (
    <>
      <SearchField className="search-wide" size="md" aria-label={tr('Search models')} placeholder={tr('Search models or providers…')} value={query} onValueChange={setQuery} autoFocus />
      <div role="group" aria-label={tr('Model source')} className="my-2 flex gap-0.5 rounded-full bg-canvas/60 p-0.5">
        {TABS.filter((t) => t.id !== 'paid' || models.some((m) => m.tier === 'paid')).map((t) => (
          <button key={t.id} type="button" aria-pressed={tab === t.id} onClick={() => setTab(t.id)} className="min-h-7 flex-1 rounded-full px-1.5 text-xs whitespace-nowrap text-muted hover:text-ink aria-pressed:bg-accent aria-pressed:text-accent-ink">
            {tr(t.label)}
          </button>
        ))}
      </div>
      <div className="grid gap-2">
        {pinnedFavorites.length > 0 && (
          <section>
            <h4 className="px-2 py-0.5 text-[11px] font-medium text-warn">{tr('Favorites')}</h4>
            <ul>{pinnedFavorites.map((m) => renderRow(m))}</ul>
          </section>
        )}
        {providers.map((provider) => {
          const list = rest.filter((m) => m.provider === provider);
          const tag = groupTag(list);
          return (
            <section key={provider} className={`brand-${brandOf(provider, list[0]?.modelId).id}`}>
              <div className="brand-banner">
                <BrandMark brand={brandOf(provider, list[0]?.modelId).mark} size={15} />
                <h4 className="brand-group-head">{PROVIDER_NAMES[provider]}</h4>
                {tag && <TierTag tier={list[0].tier} />}
                <span className="brand-count">{list.length}</span>
              </div>
              <ul>{list.map((m) => renderRow(m, Boolean(tag)))}</ul>
            </section>
          );
        })}
      </div>
      {!sorted.length && (
        <p className="p-2 text-muted">
          {!models.length ? tr('No models yet. Open Settings → Models to sync free providers.') : tr('No models match.')}
        </p>
      )}

      {ctxMenu &&
        createPortal(
          <div
            ref={menuRef}
            data-model-context-menu="true"
            role="menu"
            aria-label={tr('Options for {name}', { name: ctxMenu.model.name })}
            style={{ left: menuPos.left, top: menuPos.top }}
            className="animate-pop fixed z-50 w-56 rounded-2xl border border-line-strong bg-surface p-1.5 shadow-2xl"
          >
            <button
              type="button"
              role="menuitem"
              className="menu-item text-xs"
              onClick={() => {
                toggleFav(ctxMenu.model.id);
                setCtxMenu(null);
              }}
            >
              <span>{favorites.includes(ctxMenu.model.id) ? '★' : '☆'}</span>
              <span>{favorites.includes(ctxMenu.model.id) ? tr('Remove from Favorites') : tr('Add to Favorites')}</span>
            </button>
            {onHideModel && (
              <button
                type="button"
                role="menuitem"
                className="menu-item text-xs text-muted hover:text-bad"
                onClick={() => {
                  onHideModel(ctxMenu.model.id);
                  setCtxMenu(null);
                }}
              >
                <Icon name="close" size={12} />
                <span>{tr('Hide this model')}</span>
              </button>
            )}
            <div className="my-1 border-t border-[var(--border)]" />
            <p className="px-2 py-1 text-[11px] font-medium text-muted">{tr('Model effort')}</p>
            {(() => {
              const spec = getEffortSpec(ctxMenu.model.provider, ctxMenu.model.modelId);
              if (!spec.options.length) {
                return <p className="px-2 py-1 text-xs text-muted">{tr('Not supported')}</p>;
              }
              const current = effortByModel[ctxMenu.model.id];
              return spec.options.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={current === opt.id}
                  className="menu-item justify-between text-xs"
                  onClick={() => {
                    onEffort(ctxMenu.model.id, opt.id);
                    setCtxMenu(null);
                  }}
                >
                  <span>{opt.label}</span>
                  {current === opt.id && <Icon name="check" size={14} />}
                </button>
              ));
            })()}
          </div>,
          document.body,
        )}
    </>
  );
}
