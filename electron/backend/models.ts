// Which models are actually reachable: local Ollama, synced OpenRouter free list, keyed providers.
import path from 'node:path';
import { findLmStudio, listModels, OLLAMA_URL } from '../../src/lib/llm.js';
import type { ModelInfo, ModelsView, ProviderId } from '../../src/types/ipc.js';
import { JsonStore } from './store.js';

export type Fetch = typeof fetch;
export { OLLAMA_URL };

type Cache = {
  models: Partial<Record<ProviderId, ModelInfo[]>>;
  syncedAt: Partial<Record<ProviderId, string>>;
  ollamaRunning: boolean;
  lmstudioUrl?: string;
  errors: Partial<Record<ProviderId, string>>;
};

export const isFreeModel = (provider: ProviderId, modelId: string): boolean =>
  provider === 'ollama' ||
  provider === 'lmstudio' ||
  provider === 'llamacpp' ||
  provider === 'kilo' ||
  provider === 'pollinations' ||
  provider === 'ovh' ||
  (provider === 'opencode' && (!modelId.includes('/') || modelId.startsWith('google/'))) ||
  provider === 'google' ||
  provider === 'groq' ||
  provider === 'mistral' ||
  provider === 'nvidia' ||
  (provider === 'openrouter' && (modelId.endsWith(':free') || modelId === 'openrouter/free'));

export class ModelRegistry {
  private readonly store: JsonStore<Cache>;

  constructor(dir: string, private readonly fetcher: Fetch = fetch) {
    this.store = new JsonStore<Cache>(path.join(dir, 'models.json'), { models: {}, syncedAt: {}, ollamaRunning: false, errors: {} });
    this.store.data.errors = {};
    // Local models are only real while Ollama answers, so never trust a previous run's list.
    delete this.store.data.models.ollama;
    this.store.data.ollamaRunning = false;
    delete this.store.data.models.llamacpp;
  }

  view(): ModelsView {
    return structuredClone(this.store.data);
  }

  of(provider: ProviderId): ModelInfo[] {
    return this.store.data.models[provider] ?? [];
  }

  get ollamaRunning(): boolean {
    return this.store.data.ollamaRunning;
  }

  get lmstudioUrl(): string | undefined {
    return this.store.data.lmstudioUrl;
  }

  setError(provider: ProviderId, message: string | null): void {
    if (message) this.store.data.errors[provider] = message;
    else delete this.store.data.errors[provider];
  }

  private put(provider: ProviderId, models: ModelInfo[]): void {
    this.store.data.models[provider] = models;
    this.store.data.syncedAt[provider] = new Date().toISOString();
    this.store.save();
  }

  clear(provider: ProviderId): void {
    delete this.store.data.models[provider];
    delete this.store.data.syncedAt[provider];
    delete this.store.data.errors[provider];
    this.store.save();
  }

  /** Models served by the bundled OpenCode backend. */
  setModels(provider: ProviderId, models: ModelInfo[]): void {
    this.put(provider, models);
  }

  /** Public endpoint, no key sent. A failed sync keeps the cached list. */
  async syncOpenRouterFree(): Promise<ModelInfo[]> {
    const free = await listModels({ provider: 'openrouter', fetch: this.fetcher });
    this.put('openrouter', free);
    return free;
  }

  /** Never throws: Ollama not running is a normal state. */
  async detectOllama(baseUrl = OLLAMA_URL): Promise<{ running: boolean; models: ModelInfo[] }> {
    let models: ModelInfo[] = [];
    let running = false;
    try {
      models = await listModels({ provider: 'ollama', baseUrl, fetch: this.fetcher });
      running = true;
    } catch {
      // not installed or not started
    }
    this.store.data.ollamaRunning = running;
    this.put('ollama', models);
    return { running, models };
  }

  /** Never throws: LM Studio not running is a normal state. A failed check keeps the last list. */
  async detectLmStudio(preferred?: string): Promise<boolean> {
    try {
      const found = await findLmStudio(this.fetcher, preferred ?? this.lmstudioUrl);
      this.store.data.lmstudioUrl = found.baseUrl;
      this.put('lmstudio', found.models);
      return true;
    } catch {
      return false;
    }
  }

  /** Model list the user's own key (or custom endpoint) can see. */
  async syncKeyed(provider: ProviderId, key: string | null, baseUrl?: string, stillValid = () => true, manualModelId?: string): Promise<void> {
    let models: ModelInfo[] = [];
    try {
      models = await listModels({ provider, key, baseUrl, fetch: this.fetcher });
    } catch (error) {
      if (!manualModelId) throw error;
    }
    if (manualModelId && !models.some((m) => m.id === manualModelId)) {
      models = [{ provider, id: manualModelId, name: manualModelId, free: false, local: false, coding: /code|coder/i.test(manualModelId) }, ...models];
    }
    if (stillValid()) this.put(provider, models);
  }

  setLocalLoaded(filename: string): void {
    const model: ModelInfo = {
      provider: 'llamacpp',
      id: filename,
      name: `${filename} (Local GGUF)`,
      free: true,
      local: true,
      coding: /code|coder/i.test(filename),
    };
    this.put('llamacpp', [model]);
  }
}
