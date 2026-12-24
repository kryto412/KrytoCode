// One interface for both builds: desktop goes through the Electron preload, web calls providers directly.
import type { KrytoCodeApi, AgentRun, CustomProviderConfig, EffortLevel, ModelHealthEntry, ModelsView, OrchestratePlan, Usage } from '../types/ipc';
import { displayName, isChatModel, listModels, streamChat, type ChatTurn, type LlmModel, type LlmProvider } from './llm';

export const PROVIDER_NAMES: Record<LlmProvider, string> = {
  // The order here is the order in the model picker: free online models lead, then local ones.
  kilo: 'Kilo',
  opencode: 'OpenCode',
  pollinations: 'Pollinations',
  ovh: 'OVHcloud',
  lmstudio: 'LM Studio (local)',
  llamacpp: 'llama.cpp (local)',
  ollama: 'Ollama (local)',
  google: 'Google AI Studio',
  groq: 'GroqCloud',
  openrouter: 'OpenRouter',
  mistral: 'Mistral',
  nvidia: 'NVIDIA NIM (Free DeepSeek & Nemotron)',
  deepseek: 'DeepSeek',
  xai: 'xAI (Grok)',
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  custom: 'Custom endpoint',
};
export const KEY_PROVIDERS: LlmProvider[] = ['google', 'groq', 'openrouter', 'mistral', 'nvidia', 'deepseek', 'xai', 'anthropic', 'openai'];
const ORDER = Object.keys(PROVIDER_NAMES) as LlmProvider[];

/** An error as a person should read it, without Electron's IPC prefix. */
export const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

export interface Catalog {
  models: LlmModel[];
  errors: Partial<Record<LlmProvider, string>>;
  /** Providers with a saved key. */
  keys: LlmProvider[];
  /** How each model's recent replies went, keyed `provider:modelId`. Desktop only. */
  health?: Record<string, ModelHealthEntry>;
}

export interface Request {
  provider: LlmProvider;
  modelId: string;
  system: string;
  messages: ChatTurn[];
  effort?: EffortLevel;
  strict?: boolean;
  /** Desktop only: run the Orchestrator's roles. */
  orchestrate?: OrchestratePlan;
  /** Desktop only: lets the model use tools in this workspace. */
  agent?: AgentRun;
}

export interface Platform {
  kind: 'desktop' | 'web';
  load(): Promise<Catalog>;
  refresh(): Promise<Catalog>;
  subscribe(listener: (catalog: Catalog) => void): () => void;
  setKey(provider: LlmProvider, key: string): Promise<Catalog>;
  deleteKey(provider: LlmProvider): Promise<Catalog>;
  setCustomProvider(custom: CustomProviderConfig & { key?: string; removeKey?: boolean }): Promise<Catalog & { verified?: boolean }>;
  /** Resolves with the tokens (and any cost) the provider reported, or null when it reported none. */
  chat(request: Request, onDelta: (text: string) => void, signal: AbortSignal): Promise<Usage | null>;
}

function catalog(byProvider: ModelsView['models'], errors: Catalog['errors'], keys: LlmProvider[], health?: ModelsView['health']): Catalog {
  const added = (Object.keys(byProvider) as LlmProvider[]).filter((p) => p.startsWith('md:'));
  const models = [...ORDER, ...added].flatMap((provider) => {
    // These need a saved key to answer (OpenRouter too, even for its free models), so they appear only once one exists.
    if (['anthropic', 'openai', 'deepseek', 'xai', 'openrouter'].includes(provider) && !keys.includes(provider)) return [];
    const list = (byProvider[provider] ?? []).filter((m) => isChatModel(m.id, m.name));
    if (provider !== 'openrouter' || !list.length) return list;
    // The auto router leads, so it is the default pick when no local engine is running.
    const auto = { provider, id: 'openrouter/free', name: 'OpenRouter Free (auto)', free: true, local: false, coding: false };
    return [auto, ...list.filter((m) => m.id !== auto.id)];
  });
  return { models: models.map((m) => ({ ...m, name: displayName(m.name) })), errors, keys, health };
}

function desktop(api: KrytoCodeApi): Platform {
  const read = async (view?: ModelsView) => {
    const [models, config] = await Promise.all([view ?? api.models.list(), api.config.get()]);
    // Catalog providers are named at runtime.
    for (const [id, entry] of Object.entries(config.catalog ?? {})) PROVIDER_NAMES[id as LlmProvider] = entry!.name;
    return catalog(models.models, models.errors, Object.keys(config.keys) as LlmProvider[], models.health);
  };
  return {
    kind: 'desktop',
    load: () => read(),
    refresh: async () => read(await api.models.refresh()),
    subscribe: (listener) => api.models.onChange((view) => void read(view).then(listener)),
    setKey: async (provider, key) => (await api.keys.set(provider, key), read()),
    deleteKey: async (provider) => (await api.keys.delete(provider), read()),
    setCustomProvider: async (custom) => {
      const { models, verified } = await api.config.setCustomProvider(custom);
      return { ...(await read(models)), verified };
    },
    async chat(request, onDelta, signal) {
      const id = crypto.randomUUID();
      const off = api.chat.onDelta((from, text) => {
        if (from === id && !signal.aborted) onDelta(text);
      });
      const stop = () => void api.chat.abort(id);
      signal.addEventListener('abort', stop);
      try {
        return await api.chat.send(id, request);
      } finally {
        signal.removeEventListener('abort', stop);
        off();
      }
    },
  };
}

function web(): Platform {
  const STORE = 'kryto.keys';
  const CUSTOM_STORE = 'kryto.customProvider';
  // A browser has no OS keychain: keys stay in this site's storage.
  const keys = (): Partial<Record<LlmProvider, string>> => {
    try {
      return JSON.parse(localStorage.getItem(STORE) ?? '{}');
    } catch {
      return {};
    }
  };
  const customCfg = (): CustomProviderConfig | null => {
    try {
      return JSON.parse(localStorage.getItem(CUSTOM_STORE) ?? 'null');
    } catch {
      return null;
    }
  };
  const saveKeys = (next: Partial<Record<LlmProvider, string>>) => localStorage.setItem(STORE, JSON.stringify(next));
  let pending: Promise<Catalog> | null = null;
  const listeners = new Set<(catalog: Catalog) => void>();

  const sync = async () => {
    const saved = keys();
    const custom = customCfg();
    const byProvider: ModelsView['models'] = {};
    const errors: Catalog['errors'] = {};
    const wanted: LlmProvider[] = ['ollama', 'openrouter', ...KEY_PROVIDERS.filter((p) => p !== 'openrouter' && saved[p])];
    if (custom?.baseUrl) wanted.push('custom');
    await Promise.all(
      wanted.map(async (provider) => {
        try {
          let list = await listModels({ provider, key: saved[provider], baseUrl: provider === 'custom' ? custom?.baseUrl : undefined });
          if (provider === 'custom' && custom?.modelId && !list.some((m) => m.id === custom.modelId)) {
            list = [{ provider: 'custom', id: custom.modelId, name: custom.modelId, free: false, local: false, coding: /code|coder/i.test(custom.modelId) }, ...list];
          }
          byProvider[provider] = list;
        } catch (error) {
          if (provider === 'custom' && custom?.modelId) {
            byProvider[provider] = [{ provider: 'custom', id: custom.modelId, name: custom.modelId, free: false, local: false, coding: /code|coder/i.test(custom.modelId) }];
          } else {
            errors[provider] = error instanceof Error ? error.message : String(error);
          }
        }
      }),
    );
    const next = catalog(byProvider, errors, Object.keys(saved) as LlmProvider[]);
    listeners.forEach((listener) => listener(next));
    return next;
  };
  const refresh = () => (pending = sync());

  return {
    kind: 'web',
    load: () => pending ?? refresh(),
    refresh,
    subscribe: (listener) => (listeners.add(listener), () => void listeners.delete(listener)),
    setKey: (provider, key) => (saveKeys({ ...keys(), [provider]: key.trim() }), refresh()),
    deleteKey: (provider) => {
      const next = keys();
      delete next[provider];
      saveKeys(next);
      return refresh();
    },
    setCustomProvider: (custom) => {
      const sameUrl = customCfg()?.baseUrl === custom.baseUrl;
      localStorage.setItem(CUSTOM_STORE, JSON.stringify({ name: custom.name, baseUrl: custom.baseUrl, modelId: custom.modelId }));
      const nextKeys = keys();
      if (custom.key?.trim()) nextKeys.custom = custom.key.trim();
      else if (custom.removeKey || !sameUrl) delete nextKeys.custom;
      saveKeys(nextKeys);
      return refresh();
    },
    chat: async (request, onDelta, signal) =>
      (
        await streamChat({
          ...request,
          key: keys()[request.provider],
          baseUrl: request.provider === 'custom' ? customCfg()?.baseUrl : undefined,
          onDelta,
          signal,
        })
      ).usage,
  };
}

export const platform: Platform = window.krytocode ? desktop(window.krytocode) : web();
