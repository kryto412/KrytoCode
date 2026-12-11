// Model health, learned from real replies: which models answered, which failed, and when a failed one may be tried again.
// Replaces the hand-kept list of broken models. Saved in <userData>/model-health.json so it survives restarts.
import path from 'node:path';
import type { ModelHealthEntry, ModelHealthStatus } from '../../src/types/ipc.js';
import { isToolsUnsupported } from '../../src/lib/llm.js';
import { shouldFailover } from '../../src/lib/failover.js';
import type { Complete } from './providers.js';
import { JsonStore } from './store.js';

interface HealthRecord {
  fails: number;
  okAt?: number;
  failedAt?: number;
  retryAt?: number;
  lastError?: string;
}

const MINUTE = 60_000;
/** First failure rests 5 minutes, then 20, 80, about 5 hours, and at most a day. */
export const cooldownMs = (fails: number): number => Math.min(5 * MINUTE * 4 ** Math.max(0, fails - 1), 24 * 60 * MINUTE);
/** Entries untouched this long are dropped, so the file never grows without bound. */
const FORGET_MS = 30 * 24 * 60 * MINUTE;

export const healthKey = (provider: string, modelId: string): string => `${provider}:${modelId}`;

export class ModelHealth {
  private readonly store: JsonStore<{ models: Record<string, HealthRecord> }> | null;
  private readonly models: Record<string, HealthRecord>;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  /** Called when a model's status changes (not on every success of a healthy model). */
  onChange: (() => void) | null = null;

  /** Without a folder, health is kept in memory only. */
  constructor(dataDir?: string, private readonly now: () => number = Date.now) {
    this.store = dataDir ? new JsonStore(path.join(dataDir, 'model-health.json'), { models: {} }) : null;
    const loaded = this.store?.data.models;
    this.models = loaded && typeof loaded === 'object' ? loaded : {};
    const cutoff = this.now() - FORGET_MS;
    for (const [key, r] of Object.entries(this.models)) {
      if (!r || typeof r.fails !== 'number' || Math.max(r.okAt ?? 0, r.failedAt ?? 0) < cutoff) delete this.models[key];
    }
  }

  status(provider: string, modelId: string): ModelHealthStatus | 'unknown' {
    const r = this.models[healthKey(provider, modelId)];
    if (!r) return 'unknown';
    if ((r.retryAt ?? 0) > this.now()) return 'down';
    return r.fails > 0 ? 'flaky' : 'ok';
  }

  /** Resting after recent failures: fallbacks skip it, though the user can still pick it. */
  isDown(provider: string, modelId: string): boolean {
    return this.status(provider, modelId) === 'down';
  }

  succeeded(provider: string, modelId: string): void {
    const key = healthKey(provider, modelId);
    const before = this.status(provider, modelId);
    this.models[key] = { fails: 0, okAt: this.now() };
    this.persist(before !== 'ok');
  }

  failed(provider: string, modelId: string, message: string): void {
    const key = healthKey(provider, modelId);
    const prev = this.models[key];
    // A failure while already resting (a retry the user asked for) still counts, so the rest grows.
    const fails = (prev?.fails ?? 0) + 1;
    const at = this.now();
    this.models[key] = { ...prev, fails, failedAt: at, retryAt: at + cooldownMs(fails), lastError: message.replace(/\s+/g, ' ').trim().slice(0, 300) };
    this.persist(true);
  }

  /** A failed model check: rests for hours (fails counted as at least 4), until a later success clears it. */
  failedCheck(provider: string, modelId: string, message: string): void {
    const key = healthKey(provider, modelId);
    this.models[key] = { ...this.models[key], fails: Math.max(3, this.models[key]?.fails ?? 0) };
    this.failed(provider, modelId, message);
  }

  view(): Record<string, ModelHealthEntry> {
    const out: Record<string, ModelHealthEntry> = {};
    for (const [key, r] of Object.entries(this.models)) {
      const split = key.indexOf(':');
      const status = this.status(key.slice(0, split), key.slice(split + 1));
      if (status === 'unknown') continue;
      out[key] = { status, fails: r.fails, okAt: r.okAt, failedAt: r.failedAt, retryAt: status === 'down' ? r.retryAt : undefined, lastError: r.fails ? r.lastError : undefined };
    }
    return out;
  }

  /** Changes are written within a second; a status change is announced at once. */
  private persist(changed: boolean): void {
    if (changed) this.onChange?.();
    if (!this.store || this.saveTimer) return;
    this.saveTimer = setTimeout(() => this.flush(), 1000);
    this.saveTimer.unref?.();
  }

  flush(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    if (!this.store) return;
    this.store.data = { models: this.models };
    try {
      this.store.save();
    } catch {
      // health is a hint; failing to save it must never break a reply
    }
  }
}

/** Only failures of the model itself count: not a stop, a missing budget, bad input, or a model that just lacks tool support. */
export const isModelFailure = (error: unknown): boolean => !isToolsUnsupported(error) && shouldFailover(error instanceof Error ? error.message : String(error));

/** Records the outcome of every call made through `complete`. */
export const withHealth =
  (health: ModelHealth, complete: Complete): Complete =>
  async (request) => {
    try {
      const result = await complete(request);
      health.succeeded(request.provider, request.modelId);
      return result;
    } catch (error) {
      if (!request.signal?.aborted && isModelFailure(error)) health.failed(request.provider, request.modelId, error instanceof Error ? error.message : String(error));
      throw error;
    }
  };
