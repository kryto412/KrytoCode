// Small moving touches around the model in use: its colour in the window, its quota as fuel,
// sparkles when a free model answers fast, and its mark as the typing cursor.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { brandOf } from '../lib/brand';
import type { LlmProvider } from '../lib/llm';
import type { Model } from '../types';
import type { ProviderQuota } from '../types/ipc';
import { BrandMark } from './Brand';

/** A faint wash of the current model's colour at the bottom of the window. */
export function Ambient({ model }: { model: Model | undefined }) {
  if (!model) return null;
  return <div aria-hidden="true" className={`ambient brand-${brandOf(model.provider, model.modelId).id}`} />;
}

/** Percent of the current provider's quota left: a number, 'local' for unlimited, or null when nobody knows. */
export function useFuel(model: Model | undefined): number | 'local' | null | undefined {
  const [quotas, setQuotas] = useState<ProviderQuota[]>([]);
  useEffect(() => {
    const api = window.krytocode;
    if (!api) return;
    void api.quota.get().then(setQuotas, () => {});
    return api.quota.onChange(setQuotas);
  }, []);
  if (!model) return undefined;
  if (model.tier === 'local') return 'local';
  return quotas.find((q) => q.provider === model.provider)?.remainingPct ?? null;
}

/** A dial around the send button that drains with the quota and turns red near empty. */
export function FuelRing({ fuel, children }: { fuel: number | 'local' | null | undefined; children: ReactNode }) {
  // No model picked: no ring at all.
  if (fuel === undefined) return <>{children}</>;
  const pct = fuel === 'local' ? 100 : fuel ?? 100;
  const state = fuel === null ? 'unknown' : fuel === 'local' ? 'local' : pct <= 15 ? 'low' : pct <= 40 ? 'mid' : 'ok';
  const label = fuel === null ? 'Quota left: not reported by this provider' : fuel === 'local' ? 'Runs on this PC: no quota' : `Quota left: ${pct}%`;
  return (
    <span className="fuel" data-fuel={state} style={{ '--fuel': `${pct}%` } as React.CSSProperties} title={label}>
      {children}
    </span>
  );
}

/**
 * Watches a reply from start to finish. When a free model gets its first words out quickly,
 * a burst of sparkles flies off the chip.
 */
export function useFreeBurst(model: Model | undefined, streaming: boolean, firstText: boolean): number {
  const [burst, setBurst] = useState(0);
  const startedAt = useRef<number | null>(null);
  const fired = useRef(false);
  useEffect(() => {
    if (streaming && startedAt.current === null) {
      startedAt.current = Date.now();
      fired.current = false;
    }
    if (!streaming) startedAt.current = null;
  }, [streaming]);
  useEffect(() => {
    if (!firstText || fired.current || startedAt.current === null || model?.tier !== 'free') return;
    fired.current = true;
    if (Date.now() - startedAt.current < 2500) setBurst((n) => n + 1);
  }, [firstText, model?.tier]);
  return burst;
}

const SPARKS = Array.from({ length: 10 }, (_, i) => {
  const angle = (i / 10) * Math.PI * 2 + 0.3;
  const reach = 22 + (i % 3) * 9;
  return { x: Math.cos(angle) * reach, y: Math.sin(angle) * reach - 6, delay: (i % 4) * 40 };
});

export function SparkleBurst({ burst }: { burst: number }) {
  if (!burst) return null;
  return (
    <span key={burst} aria-hidden="true" className="burst">
      {SPARKS.map((s, i) => (
        <i key={i} style={{ '--x': `${s.x}px`, '--y': `${s.y}px`, animationDelay: `${s.delay}ms` } as React.CSSProperties} />
      ))}
    </span>
  );
}

/** The typing cursor at the end of a streaming reply, drawn as the vendor's mark. */
export function StreamCursor({ provider, modelId }: { provider: LlmProvider; modelId?: string }) {
  const brand = brandOf(provider, modelId);
  return (
    <span aria-hidden="true" className={`stream-cursor brand-${brand.id}`}>
      {brand.id === 'local' ? <span className="stream-prompt">›_</span> : <BrandMark brand={brand.mark} size={14} />}
    </span>
  );
}
