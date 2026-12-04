// The public models.dev catalog (the list OpenCode uses), trimmed to providers KrytoCode can call:
// an OpenAI-compatible HTTPS endpoint plus an API key.
import path from 'node:path';
import type { CatalogProvider, ModelInfo, ProviderId } from '../../src/types/ipc.js';
import type { Fetch } from './models.js';
import { JsonStore } from './store.js';

export const CATALOG_URL = 'https://models.dev/api.json';
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

export interface CatalogEntry extends CatalogProvider {
  baseUrl: string;
  models: ModelInfo[];
}

/** models.dev lists these without an address because they ship their own SDK; both also speak the OpenAI protocol. */
const BASE_OVERRIDES: Record<string, string> = {
  cerebras: 'https://api.cerebras.ai/v1',
  cohere: 'https://api.cohere.ai/compatibility/v1',
};
const OPENAI_STYLE = new Set(['@ai-sdk/openai-compatible', '@openrouter/ai-sdk-provider']);
/** Built into KrytoCode, signed in through OpenCode, or (OpenCode's own) only allowed inside OpenCode. */
const SKIP = /^(openrouter|google|groq|mistral|nvidia|deepseek|xai|anthropic|openai|ollama|lmstudio|kilo|github-copilot|opencode(-.*)?)$/;
/** A zero price on a subscription plan is not a free model. */
const PLAN = /\b(coding|token|code) plan\b|for coding|devpass|-plan(-|$)/i;
/** Free on a trial key but possibly billed on a production key, so a zero price is not trusted. */
const UNTRUSTED_PRICES = new Set(['cohere']);
/** Routers that pick any model, priced by whatever they pick. */
const ROUTER = /(^|\/)auto(-model)?$/i;
const ID = /^[a-z0-9][a-z0-9._-]{0,59}$/;

const httpsUrl = (value: unknown): string | undefined => {
  if (typeof value !== 'string' || value.includes('$')) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.toString().replace(/\/$/, '') : undefined;
  } catch {
    return undefined;
  }
};

export function parseCatalog(json: unknown): CatalogEntry[] {
  const entries: CatalogEntry[] = [];
  for (const [key, raw] of Object.entries((json ?? {}) as Record<string, any>)) {
    if (!ID.test(key) || SKIP.test(key)) continue;
    const baseUrl = BASE_OVERRIDES[key] ?? (OPENAI_STYLE.has(raw?.npm) ? httpsUrl(raw.api) : undefined);
    if (!baseUrl) continue;
    const id = `md:${key}` as ProviderId;
    const name = String(raw.name ?? key).slice(0, 60);
    const models = Object.values((raw.models ?? {}) as Record<string, any>)
      .filter((m) => typeof m?.id === 'string' && m.id.length <= 200 && m.status !== 'deprecated')
      .filter((m) => !m.modalities?.output || m.modalities.output.includes('text'))
      .filter((m) => !/embed|rerank|whisper|transcribe|tts|moderation|guard/i.test(m.id))
      .map((m): ModelInfo => ({
        provider: id,
        id: m.id,
        name: String(m.name ?? m.id).slice(0, 120),
        free: m.cost?.input === 0 && m.cost?.output === 0 && !PLAN.test(name) && !PLAN.test(key) && !UNTRUSTED_PRICES.has(key) && !ROUTER.test(m.id),
        local: false,
        coding: m.tool_call === true,
      }))
      .sort((a, b) => Number(b.free) - Number(a.free) || a.name.localeCompare(b.name));
    if (!models.length) continue;
    entries.push({ id, name, host: new URL(baseUrl).host, baseUrl, docUrl: httpsUrl(raw.doc), total: models.length, free: models.filter((m) => m.free).length, models });
  }
  return entries.sort((a, b) => a.name.localeCompare(b.name));
}

export class ProviderCatalog {
  private readonly store: JsonStore<{ at: number; entries: CatalogEntry[] }>;
  private loading: Promise<CatalogEntry[]> | null = null;

  constructor(dir: string, private readonly fetcher: Fetch = fetch) {
    this.store = new JsonStore(path.join(dir, 'modelsdev.json'), { at: 0, entries: [] as CatalogEntry[] });
  }

  /** Cached for a day. If models.dev cannot be reached, the older copy is used. */
  list(): Promise<CatalogEntry[]> {
    if (this.store.data.entries.length && Date.now() - this.store.data.at < MAX_AGE_MS) return Promise.resolve(this.store.data.entries);
    this.loading ??= this.download().finally(() => (this.loading = null));
    return this.loading;
  }

  async find(id: string): Promise<CatalogEntry> {
    const entry = (await this.list()).find((e) => e.id === id);
    if (!entry) throw new Error(`${id.slice(3)} is not in the provider catalog`);
    return entry;
  }

  private async download(): Promise<CatalogEntry[]> {
    try {
      const response = await this.fetcher(CATALOG_URL, { signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const entries = parseCatalog(await response.json());
      if (!entries.length) throw new Error('empty list');
      Object.assign(this.store.data, { at: Date.now(), entries });
      this.store.save();
      return entries;
    } catch (error) {
      if (this.store.data.entries.length) return this.store.data.entries;
      throw new Error(`Cannot load the provider catalog from models.dev: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * Throws when the provider refuses the key. Returns false when the key could not be proven:
   * some providers list models to anyone, and a paid model is never called just to test.
   */
  async checkKey(entry: CatalogEntry, key: string): Promise<boolean> {
    const send = async (route: string, auth: boolean, body?: unknown) => {
      try {
        return await this.fetcher(entry.baseUrl + route, {
          method: body ? 'POST' : 'GET',
          headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(auth ? { authorization: `Bearer ${key}` } : {}) },
          body: body ? JSON.stringify(body) : undefined,
          redirect: 'error',
          signal: AbortSignal.timeout(20_000),
        });
      } catch {
        throw new Error(`Cannot reach ${entry.host}. Check that you are online.`);
      }
    };
    const refuse = (response: Response) => {
      if (response.status === 401 || response.status === 403) throw new Error(`${entry.name} rejected this key (HTTP ${response.status}).`);
    };
    const listed = await send('/models', true);
    refuse(listed);
    // A list that needs no key proves nothing about this one.
    const open = await send('/models', false).then((r) => r.ok, () => false);
    if (listed.ok && !open) return true;
    const free = entry.models.find((m) => m.free);
    if (!free) return false;
    const reply = await send('/chat/completions', true, { model: free.id, max_tokens: 1, messages: [{ role: 'user', content: 'ok' }] });
    refuse(reply);
    return reply.ok;
  }
}
