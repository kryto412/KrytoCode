// Checks which models answer: one tiny prompt each, with no fallback to another model.
// One provider's models go one after another (free tiers rate-limit bursts); providers run side by side.
import type { ModelCheckResult, ModelRef, ProviderId } from '../../src/types/ipc.js';
import type { ModelHealth } from './health.js';
import type { Complete } from './providers.js';

export interface CheckDeps {
  complete: Complete;
  health: ModelHealth;
  keyFor(provider: ProviderId): string | null;
  baseUrlFor(provider: ProviderId): string | undefined;
}

export interface CheckOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  parallel?: number;
  /** Pause before the one retry of a rate-limited model. */
  retryAfterMs?: number;
  /** Gap between two models of one provider, so free tiers do not rate-limit the check itself. */
  spacingMs?: number;
  onResult?(result: ModelCheckResult, done: number, total: number): void;
}

const short = (message: string) => message.replace(/\s+/g, ' ').trim().slice(0, 200);
/** Rate limits and overload pass; a model that is gone, unpaid or out of quota does not. */
const isBusy = (message: string) =>
  /HTTP 429|rate.?limit|limit reached|free-limit|high demand|overloaded|capacity|try again later|HTTP 503/i.test(message) && !/exceeded your current quota/i.test(message);
const pause = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true });
  });

export async function checkModels(items: ModelRef[], deps: CheckDeps, opts: CheckOptions = {}): Promise<ModelCheckResult[]> {
  const timeoutMs = opts.timeoutMs ?? 45_000;
  const results: ModelCheckResult[] = new Array(items.length);
  const byProvider = new Map<ProviderId, number[]>();
  items.forEach((item, i) => byProvider.set(item.provider, [...(byProvider.get(item.provider) ?? []), i]));
  let done = 0;

  const checkOne = async (i: number): Promise<void> => {
    let result = await attempt(i);
    if (!result.ok && result.busy && !opts.signal?.aborted) {
      await pause(opts.retryAfterMs ?? 15_000, opts.signal);
      if (!opts.signal?.aborted) result = await attempt(i);
    }
    // A cancel by the user says nothing about the model; a busy one rests minutes, a broken one hours.
    if (!result.ok && !opts.signal?.aborted) {
      // The app's own calls may have recorded it already; counting it again would stretch a short rest.
      if (result.busy) {
        if (!deps.health.isDown(result.provider, result.modelId)) deps.health.failed(result.provider, result.modelId, result.error ?? 'Busy');
      }
      else deps.health.failedCheck(result.provider, result.modelId, result.error ?? 'Failed');
    }
    results[i] = result;
    done++;
    opts.onResult?.(result, done, items.length);
  };

  const attempt = async (i: number): Promise<ModelCheckResult> => {
    const { provider, modelId } = items[i];
    const started = Date.now();
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), timeoutMs);
    const signal = opts.signal ? AbortSignal.any([opts.signal, timeout.signal]) : timeout.signal;
    // A provider that ignores the signal must not hold up the whole check.
    const stopped = new Promise<never>((_, reject) => {
      if (signal.aborted) reject(new Error('Stopped'));
      signal.addEventListener('abort', () => reject(new Error('Stopped')), { once: true });
    });
    stopped.catch(() => {});
    let result: ModelCheckResult;
    try {
      const reply = await Promise.race([stopped, deps.complete({
        provider,
        modelId,
        // Some providers refuse an empty system message.
        system: 'Answer in as few words as possible.',
        prompt: 'Reply with only the word OK.',
        strict: true,
        key: deps.keyFor(provider),
        baseUrl: deps.baseUrlFor(provider),
        signal,
      })]);
      const text = reply.text.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim();
      result = text ? { provider, modelId, ok: true, ms: Date.now() - started } : { provider, modelId, ok: false, ms: Date.now() - started, error: 'Empty reply' };
    } catch (error) {
      const message = timeout.signal.aborted && !opts.signal?.aborted ? `No reply in ${Math.round(timeoutMs / 1000)}s` : error instanceof Error ? error.message : String(error);
      result = { provider, modelId, ok: false, ms: Date.now() - started, error: short(message), ...(isBusy(message) ? { busy: true } : {}) };
    } finally {
      clearTimeout(timer);
    }
    return result;
  };

  const queues = [...byProvider.values()];
  const worker = async () => {
    for (let queue = queues.shift(); queue; queue = queues.shift()) {
      for (const [n, i] of queue.entries()) {
        if (n && !opts.signal?.aborted) await pause(opts.spacingMs ?? 1500, opts.signal);
        if (opts.signal?.aborted) {
          results[i] = { ...items[i], ok: false, ms: 0, error: 'Cancelled' };
          continue;
        }
        await checkOne(i);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, opts.parallel ?? 6) }, worker));
  return results;
}
