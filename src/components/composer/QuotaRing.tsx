import { useEffect, useState, type FormEvent } from 'react';
import { PROVIDER_NAMES } from '../../lib/platform';
import type { Model, Prefs } from '../../types';
import type { ProviderQuota } from '../../types/ipc';
import Menu from './Menu';
import { BrandMark } from '../Brand';
import { brandOf } from '../../lib/brand';

const CIRCUMFERENCE = 2 * Math.PI * 8;
const BLUE = '#5b9dff';

export interface ContextXRay {
  systemTokens: number;
  attachedTokens: number;
  historyTokens: number;
  attachedItems: { messageId: number; label: string; tokens: number }[];
  canCompact: boolean;
}

interface Props {
  models: Model[];
  model: Model | undefined;
  contextTokens: number;
  xray?: ContextXRay;
  onPruneAttachment?: (messageId: number, label: string) => void;
  onCompactHistory?: () => void;
  compacting?: boolean;
  mode: Exclude<Prefs['quotaIndicatorMode'], 'off'>;
  up: boolean;
}

function contextLimitFor(model: Model | undefined): number {
  if (!model) return 128_000;
  if (model.provider === 'google' || /gemini/i.test(model.modelId)) return 1_000_000;
  if (model.provider === 'anthropic' || /claude/i.test(model.modelId)) return 200_000;
  if (model.tier === 'local') return 32_000;
  return 128_000;
}

function fmtTok(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 10_000 ? 0 : 1)}k`;
  return String(n);
}

export default function QuotaRing({ models, model, contextTokens, xray, onPruneAttachment, onCompactHistory, compacting, mode, up }: Props) {
  const [quotas, setQuotas] = useState<ProviderQuota[]>([]);
  const [capDraft, setCapDraft] = useState('');

  useEffect(() => {
    const api = window.krytocode;
    if (!api) return;
    void api.quota.get().then(setQuotas, () => {});
    return api.quota.onChange(setQuotas);
  }, []);

  const providers = [...new Set(models.map((m) => m.provider))];
  const ctxLimit = contextLimitFor(model);
  const ctxPct = Math.min(100, Math.max(0, Math.round((contextTokens / ctxLimit) * 1000) / 10));
  const ctxLabel = `${fmtTok(contextTokens)} / ${fmtTok(ctxLimit)} ctx`;

  const row = (provider: Model['provider']) => {
    const quota = quotas.find((q) => q.provider === provider);
    const left = quota?.remainingPct ?? null;
    const used = quota ? quota.month.input + quota.month.output : 0;
    const sessionUsed = quota ? quota.session.input + quota.session.output : 0;
    const localOnly = models.some((m) => m.provider === provider && m.tier === 'local');
    return {
      left,
      used,
      sessionUsed,
      source: quota?.source ?? 'unmetered',
      resetsAt: quota?.resetsAt ?? null,
      localOnly,
    };
  };

  const maxUsed = Math.max(1, ...providers.map((p) => row(p).used));
  const current = model ? row(model.provider) : null;
  const hasRealQuota = mode === 'auto' && current?.left !== null && current?.left !== undefined;
  const ringPct = hasRealQuota ? current!.left! : ctxPct;

  const FREE_OR_LOCAL = new Set(['openrouter', 'nvidia', 'groq', 'google', 'mistral', 'ollama', 'lmstudio', 'custom', 'kilo', 'pollinations', 'ovh']);
  const freeLocalQuotas = quotas.filter((q) => FREE_OR_LOCAL.has(q.provider));
  const freeInput = freeLocalQuotas.reduce((s, q) => s + q.month.input, 0);
  const freeOutput = freeLocalQuotas.reduce((s, q) => s + q.month.output, 0);
  const estimatedSavedUsd = (freeInput * 3 + freeOutput * 15) / 1_000_000;

  const ariaLabel = model
    ? hasRealQuota
      ? `Quota for ${PROVIDER_NAMES[model.provider]}: ${current!.left}% left`
      : model.tier === 'local'
        ? `Local · ∞ (${ctxLabel})`
        : `Context: ${ctxLabel}`
    : 'Token & context indicator';

  const saveCap = async (e: FormEvent) => {
    e.preventDefault();
    if (!model || !window.krytocode) return;
    const val = Number(capDraft.trim());
    if (!Number.isFinite(val) || val <= 0) return;
    await window.krytocode.config.setBudget(model.provider, { monthlyTokens: Math.round(val) });
    setCapDraft('');
    setQuotas(await window.krytocode.quota.get());
  };

  return (
    <Menu
      label={ariaLabel}
      triggerClass="icon-btn rounded-full"
      up={up}
      align="right"
      width="w-80"
      trigger={
        <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" className="-rotate-90">
          <circle cx="10" cy="10" r="8" fill="none" strokeWidth="2" stroke="var(--border-strong)" />
          <circle
            cx="10"
            cy="10"
            r="8"
            fill="none"
            stroke={BLUE}
            strokeWidth="2"
            strokeLinecap="round"
            strokeDasharray={`${(ringPct / 100) * CIRCUMFERENCE} ${CIRCUMFERENCE}`}
          />
        </svg>
      }
    >
      {() => (
        <div className="grid gap-3 p-1.5 text-xs">
          <div className="flex items-center justify-between border-b border-[var(--border)] pb-2">
            <span className="font-medium">{model?.tier === 'local' ? 'Local · ∞' : 'Context Window'}</span>
            <span className="text-muted">{ctxLabel}</span>
          </div>

          {xray && (
            <div className="grid gap-1.5 border-b border-[var(--border)] pb-2.5">
              <div className="flex items-center justify-between text-[11px] text-muted">
                <span>Context X-Ray</span>
                <span>{fmtTok(xray.systemTokens + xray.attachedTokens + xray.historyTokens)} tok</span>
              </div>
              {(() => {
                const total = Math.max(1, xray.systemTokens + xray.attachedTokens + xray.historyTokens);
                const sysW = Math.round((xray.systemTokens / total) * 100);
                const attW = Math.round((xray.attachedTokens / total) * 100);
                const histW = Math.max(0, 100 - sysW - attW);
                return (
                  <div className="flex h-1.5 overflow-hidden rounded-full bg-raised" aria-hidden="true">
                    <div className="h-full bg-muted/60" style={{ width: `${sysW}%` }} />
                    <div className="h-full bg-warn" style={{ width: `${attW}%` }} />
                    <div className="h-full bg-good" style={{ width: `${histW}%` }} />
                  </div>
                );
              })()}
              <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted">
                <span>System {fmtTok(xray.systemTokens)}</span>
                <span>Attached {fmtTok(xray.attachedTokens)}</span>
                <span>History {fmtTok(xray.historyTokens)}</span>
              </div>
              {xray.attachedItems.length > 0 && onPruneAttachment && (
                <ul className="mt-1 grid gap-1">
                  {xray.attachedItems.map((item) => (
                    <li key={`${item.messageId}-${item.label}`} className="flex items-center justify-between gap-2 rounded bg-sidebar px-2 py-1 text-[11px]">
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      <span className="text-muted">{fmtTok(item.tokens)}</span>
                      <button
                        type="button"
                        aria-label={`Prune ${item.label}`}
                        title="Remove from future context"
                        onClick={() => onPruneAttachment(item.messageId, item.label)}
                        className="text-muted hover:text-bad"
                      >
                        ×
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {xray.canCompact && onCompactHistory && (
                <button
                  type="button"
                  disabled={compacting}
                  onClick={onCompactHistory}
                  className="btn mt-1 min-h-7 justify-center text-[11px]"
                >
                  {compacting ? 'Compacting older turns…' : 'Compact Older Turns'}
                </button>
              )}
            </div>
          )}

          <ul className="grid gap-2">
            {providers.map((provider) => {
              const { left, used, sessionUsed, source, resetsAt, localOnly } = row(provider);
              const showPct = mode === 'auto' && left !== null;
              return (
                <li key={provider} className={`brand-${brandOf(provider).id} quota-card grid gap-0.5`} data-current={provider === model?.provider}>
                  <div className="flex items-center gap-2.5">
                    <span className="brand-tile">
                      <BrandMark brand={brandOf(provider).mark} size={16} />
                    </span>
                    <span className={`brand-group-head min-w-0 flex-1 truncate ${provider === model?.provider ? 'font-semibold' : ''}`}>{PROVIDER_NAMES[provider]}</span>
                    <span className="quota-figure">
                      {localOnly ? 'Local · ∞' : showPct ? `${left}% left` : `${fmtTok(used)} tok`}
                    </span>
                  </div>
                  {!showPct && !localOnly && (
                    <div aria-hidden="true" className="quota-bar">
                      <i style={{ width: `${Math.max(used > 0 ? 4 : 0, Math.round((used / maxUsed) * 100))}%` }} />
                    </div>
                  )}
                  {showPct ? (
                    <>
                      <div aria-hidden="true" className="mt-0.5 h-1 overflow-hidden rounded-full bg-raised">
                        <div className="h-full" style={{ width: `${left}%`, background: 'var(--b)' }} />
                      </div>
                      <p className="text-[11px] text-muted">
                        Source: {source}
                        {resetsAt ? ` · resets ${resetsAt}` : ''}
                      </p>
                    </>
                  ) : !localOnly ? (
                    <p className="text-[11px] text-muted">
                      {mode === 'tokens'
                        ? `${sessionUsed.toLocaleString()} session · ${used.toLocaleString()} month`
                        : 'Remaining balance not exposed by provider'}
                    </p>
                  ) : null}
                  {used > 0 && showPct && (
                    <p className="text-[11px] text-muted">{used.toLocaleString()} tokens this month</p>
                  )}
                </li>
              );
            })}
          </ul>

          {model && !model.tier.includes('local') && current?.left === null && window.krytocode && (
            <form onSubmit={saveCap} className="flex gap-1.5 border-t border-[var(--border)] pt-2">
              <input
                type="number"
                min="1000"
                step="1000"
                className="field min-h-7 flex-1 text-xs"
                placeholder="Optional monthly token cap…"
                value={capDraft}
                onChange={(e) => setCapDraft(e.target.value)}
              />
              <button type="submit" className="btn min-h-7 px-2 text-xs" disabled={!capDraft.trim()}>
                Set cap
              </button>
            </form>
          )}

          {!providers.length && <p className="text-muted">No providers connected.</p>}

          {(freeInput + freeOutput > 0 || window.krytocode) && (
            <div className="border-t border-[var(--border)] pt-2">
              <p className="font-medium text-good">
                Saved ~${estimatedSavedUsd.toFixed(2)} this month using Free &amp; Local routing
              </p>
              <p className="text-[11px] text-muted">
                Estimate vs. standard frontier API rates ({fmtTok(freeInput + freeOutput)} free/local tok)
              </p>
            </div>
          )}
        </div>
      )}
    </Menu>
  );
}
