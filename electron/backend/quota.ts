import path from 'node:path';
import type { Budget, ProviderId, ProviderQuota, QuotaRing, Usage } from '../../src/types/ipc.js';
import { PROVIDER_IDS } from './config.js';
import { isFreeModel, type Fetch } from './models.js';
import { JsonStore } from './store.js';

/** Plug-in point for subscription endpoints that report their own quota. */
export interface QuotaAdapter {
  provider: ProviderId;
  read(): Promise<{ remainingPct: number; resetsAt: string | null } | null>;
}

type Months = Record<string, Partial<Record<ProviderId, Usage>>>;
/** `free` is the part of `months` from free models, which never counts against a budget. */
type Ledger = { months: Months; free: Months };

const monthKey = (date: Date) => date.toISOString().slice(0, 7); // UTC
const nextMonth = (date: Date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)).toISOString();
const clampPct = (n: number) => Math.round(Math.min(100, Math.max(0, n)) * 10) / 10;
const add = (a: Usage | undefined, b: Usage): Usage => ({
  input: (a?.input ?? 0) + b.input,
  output: (a?.output ?? 0) + b.output,
});

/** OpenRouter's own per-key spending limit. Cached for a minute per key. */
export function openRouterQuota(key: () => string | null, fetcher: Fetch = fetch): QuotaAdapter {
  let cache: { key: string; at: number; value: { remainingPct: number; resetsAt: null } | null } | null = null;
  return {
    provider: 'openrouter',
    async read() {
      const current = key();
      if (!current) return null;
      if (cache?.key === current && Date.now() - cache.at < 60_000) return cache.value;
      const response = await fetcher('https://openrouter.ai/api/v1/auth/key', {
        headers: { authorization: `Bearer ${current}` },
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) return null;
      const { data } = (await response.json()) as { data?: { limit?: number | null; limit_remaining?: number | null } };
      // A null limit means the key has no cap.
      const value =
        typeof data?.limit === 'number' && typeof data.limit_remaining === 'number'
          ? { remainingPct: data.limit > 0 ? (data.limit_remaining / data.limit) * 100 : 0, resetsAt: null }
          : null;
      cache = { key: current, at: Date.now(), value };
      return value;
    },
  };
}

/** The tightest of the token and USD caps; null when neither is set. */
function budgetRemaining(budget: Budget | undefined, used: Usage): number | null {
  if (!budget) return null;
  const left: number[] = [];
  const share = (spent: number, cap: number) => (cap > 0 ? 100 - (spent / cap) * 100 : 0);
  if (budget.monthlyTokens !== undefined) left.push(share(used.input + used.output, budget.monthlyTokens));
  if (budget.monthlyUsd !== undefined) {
    const spent = (used.input * (budget.usdPerMInput ?? 0) + used.output * (budget.usdPerMOutput ?? 0)) / 1e6;
    left.push(share(spent, budget.monthlyUsd));
  }
  return left.length ? clampPct(Math.min(...left)) : null;
}

export class QuotaTracker {
  private readonly ledger: JsonStore<Ledger>;
  private readonly session: Partial<Record<ProviderId, Usage>> = {};
  private readonly liveHeaders = new Map<ProviderId, { remainingPct: number; resetsAt: string | null }>();
  private readonly adapters = new Map<ProviderId, QuotaAdapter>();

  constructor(
    dir: string,
    private readonly budgets: () => Partial<Record<ProviderId, Budget>>,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.ledger = new JsonStore<Ledger>(path.join(dir, 'usage.json'), { months: {}, free: {} });
  }

  register(adapter: QuotaAdapter): void {
    this.adapters.set(adapter.provider, adapter);
  }

  record(provider: ProviderId, usage: Usage, free = false, rateLimit?: { remainingPct: number; resetsAt: string | null }): void {
    this.session[provider] = add(this.session[provider], usage);
    if (rateLimit) this.liveHeaders.set(provider, rateLimit);
    const month = (this.ledger.data.months[monthKey(this.now())] ??= {});
    month[provider] = add(month[provider], usage);
    if (free) {
      const freeMonth = (this.ledger.data.free[monthKey(this.now())] ??= {});
      freeMonth[provider] = add(freeMonth[provider], usage);
    }
    this.ledger.save();
  }

  private monthUsage(provider: ProviderId): Usage {
    return this.ledger.data.months[monthKey(this.now())]?.[provider] ?? { input: 0, output: 0 };
  }

  private billable(provider: ProviderId): Usage {
    const total = this.monthUsage(provider);
    const free = this.ledger.data.free[monthKey(this.now())]?.[provider];
    return { input: total.input - (free?.input ?? 0), output: total.output - (free?.output ?? 0) };
  }

  exhausted(provider: ProviderId): boolean {
    return budgetRemaining(this.budgets()[provider], this.billable(provider)) === 0;
  }

  /** Providers added at runtime, such as catalog ones. */
  extraProviders: () => ProviderId[] = () => [];

  async snapshot(): Promise<ProviderQuota[]> {
    return Promise.all(
      [...PROVIDER_IDS, ...this.extraProviders()].map(async (provider): Promise<ProviderQuota> => {
        const budget = this.budgets()[provider];
        const month = this.monthUsage(provider);
        const base = { provider, session: this.session[provider] ?? { input: 0, output: 0 }, month, budget: budget ?? null };
        const subscription = await this.adapters.get(provider)?.read().catch(() => null);
        const headerReading = this.liveHeaders.get(provider) ?? null;
        const capped = budgetRemaining(budget, this.billable(provider));
        // Whichever limit is tighter wins.
        if (subscription && (capped === null || subscription.remainingPct <= capped)) {
          return { ...base, remainingPct: clampPct(subscription.remainingPct), source: 'subscription', resetsAt: subscription.resetsAt };
        }
        if (headerReading && (capped === null || headerReading.remainingPct <= capped)) {
          return { ...base, remainingPct: clampPct(headerReading.remainingPct), source: 'headers', resetsAt: headerReading.resetsAt };
        }
        const remainingPct = capped;
        return remainingPct === null
          ? { ...base, remainingPct, source: 'unmetered', resetsAt: null }
          : { ...base, remainingPct, source: 'budget', resetsAt: nextMonth(this.now()) };
      }),
    );
  }

  /** What the ring beside Send shows for the selected model. */
  async ring(provider: ProviderId, modelId: string): Promise<QuotaRing> {
    if (isFreeModel(provider, modelId)) return { unlimited: true, remainingPct: 100, source: 'unmetered' };
    const found = (await this.snapshot()).find((q) => q.provider === provider)!;
    // A null percentage here means "no cap set", not "unlimited".
    return { unlimited: false, remainingPct: found.remainingPct, source: found.source };
  }
}
