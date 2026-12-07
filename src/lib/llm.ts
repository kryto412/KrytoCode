// Model listing and streaming, shared by the Electron main process and the web build.
// Pure fetch, no imports.

export type LlmProvider =
  | 'openrouter'
  | 'google'
  | 'groq'
  | 'mistral'
  | 'nvidia'
  | 'deepseek'
  | 'xai'
  | 'ollama'
  | 'lmstudio'
  | 'llamacpp'
  | 'anthropic'
  | 'openai'
  | 'custom'
  | 'opencode'
  | 'kilo'
  | 'pollinations'
  | 'ovh'
  | `md:${string}`;

export interface LlmModel {
  provider: LlmProvider;
  id: string;
  name: string;
  free: boolean;
  local: boolean;
  coding: boolean;
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface Connection {
  provider: LlmProvider;
  key?: string | null;
  baseUrl?: string;
  fetch?: typeof fetch;
}

export type EffortLevel = 'auto' | 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'standard' | 'deep';

export interface StreamRequest extends Connection {
  modelId: string;
  system: string;
  messages: ChatTurn[];
  effort?: EffortLevel;
  signal?: AbortSignal;
  onDelta?: (text: string) => void;
}

export interface RateLimitReading {
  remainingPct: number;
  resetsAt: string | null;
}

export interface StreamResult {
  text: string;
  /** `cost` is USD, when the provider reports it (OpenRouter does). */
  usage: { input: number; output: number; cost?: number };
  rateLimit?: RateLimitReading;
}

function parseRateLimitHeaders(headers: Headers): RateLimitReading | undefined {
  const num = (name: string) => {
    const v = headers.get(name);
    if (v === null || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  // OpenAI / Groq / OpenAI-compatible headers
  const remTok = num('x-ratelimit-remaining-tokens') ?? num('anthropic-ratelimit-tokens-remaining');
  const limTok = num('x-ratelimit-limit-tokens') ?? num('anthropic-ratelimit-tokens-limit');
  const remReq = num('x-ratelimit-remaining-requests') ?? num('anthropic-ratelimit-requests-remaining');
  const limReq = num('x-ratelimit-limit-requests') ?? num('anthropic-ratelimit-requests-limit');
  const pcts: number[] = [];
  if (remTok !== null && limTok !== null && limTok > 0) pcts.push((remTok / limTok) * 100);
  if (remReq !== null && limReq !== null && limReq > 0) pcts.push((remReq / limReq) * 100);
  if (!pcts.length) return undefined;
  const resetsAt =
    headers.get('x-ratelimit-reset-tokens') ??
    headers.get('x-ratelimit-reset-requests') ??
    headers.get('anthropic-ratelimit-tokens-reset') ??
    headers.get('anthropic-ratelimit-requests-reset') ??
    null;
  return {
    remainingPct: Math.round(Math.min(100, Math.max(0, Math.min(...pcts))) * 10) / 10,
    resetsAt,
  };
}

export const OLLAMA_URL = 'http://127.0.0.1:11434';
/** Where KrytoCode starts its own llama-server; 1234 and 1235 belong to LM Studio. */
export const LLAMACPP_URL = 'http://127.0.0.1:8089/v1';
/** LM Studio's default port first; it moves to 1235 when 1234 is taken. */
export const LMSTUDIO_URLS = ['http://127.0.0.1:1234/v1', 'http://127.0.0.1:1235/v1'];

const LABEL: Record<LlmProvider, string> = {
  openrouter: 'OpenRouter',
  google: 'Google AI Studio',
  groq: 'GroqCloud',
  mistral: 'Mistral',
  nvidia: 'NVIDIA NIM',
  deepseek: 'DeepSeek',
  xai: 'xAI (Grok)',
  ollama: 'Ollama',
  lmstudio: 'LM Studio',
  llamacpp: 'llama.cpp',
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  custom: 'Custom endpoint',
  opencode: 'OpenCode',
  kilo: 'Kilo',
  pollinations: 'Pollinations',
  ovh: 'OVHcloud',
};
/** Catalog providers (`md:name`) have no fixed label or address. */
const isCatalog = (provider: LlmProvider): provider is `md:${string}` => provider.startsWith('md:');
const labelOf = (provider: LlmProvider): string => LABEL[provider] ?? provider.slice(3);
const CODING = /code|coder|codestral|devstral|starcoder|deepseek|qwen/i;
const NOT_CHAT = /embed|whisper|tts|dall-e|moderation|image|audio|realtime|transcribe|rerank|sora|guard|pixtral|lyria|veo|imagen|music|speech/i;
/** A model's name as shown. "(free)" and a trailing "Free" repeat the tag beside the name; "Auto Free" is a real name. */
export const displayName = (name: string): string =>
  name
    .replace(/\s*\(free\)|:free$/gi, '')
    .replace(/\s*\(your (\S+) account\)/i, ' · $1')
    .replace(/^(?!auto free$)(.+?)\s+free$/i, '$1')
    .trim();

/** False for music, image, speech and embedding models, which cannot answer a chat. */
export const isChatModel = (id: string, name = '') => !NOT_CHAT.test(id) && !NOT_CHAT.test(name);

const model = (provider: LlmProvider, id: string, name?: string, free = false): LlmModel => ({
  provider, id, name: name || id, free, local: provider === 'ollama' || provider === 'lmstudio', coding: CODING.test(id),
});

function headersFor({ provider, key }: Connection): Record<string, string> {
  if (provider === 'google') return { 'x-goog-api-key': key ?? '' };
  if (provider === 'anthropic') {
    return { 'x-api-key': key ?? '', 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' };
  }
  return key ? { authorization: `Bearer ${key}` } : {};
}

function baseOf({ provider, baseUrl }: Connection): string {
  const base = isCatalog(provider) ? baseUrl : {
    openrouter: 'https://openrouter.ai/api/v1',
    google: 'https://generativelanguage.googleapis.com/v1beta',
    groq: 'https://api.groq.com/openai/v1',
    mistral: 'https://api.mistral.ai/v1',
    nvidia: 'https://integrate.api.nvidia.com/v1',
    deepseek: 'https://api.deepseek.com/v1',
    xai: 'https://api.x.ai/v1',
    ollama: baseUrl ?? OLLAMA_URL,
    lmstudio: baseUrl ?? LMSTUDIO_URLS[0],
    llamacpp: baseUrl ?? LLAMACPP_URL,
    anthropic: 'https://api.anthropic.com/v1',
    openai: 'https://api.openai.com/v1',
    custom: baseUrl,
    // Served through the local `opencode serve` process in the desktop app, never called directly.
    opencode: undefined,
    // These three answer without a key, within a per-address rate limit.
    kilo: 'https://api.kilo.ai/api/gateway',
    pollinations: 'https://text.pollinations.ai/openai',
    ovh: 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1',
  }[provider];
  if (!base) throw new Error(provider === 'opencode' ? 'OpenCode free models run only in the desktop app' : 'Set a base URL for the custom provider');
  return base;
}

/** fetch that turns every failure into a sentence a person can act on. */
async function request(from: Connection, url: string, init: RequestInit = {}): Promise<Response> {
  const name = labelOf(from.provider);
  let response: Response;
  try {
    // redirect: 'error' so credentials are never replayed to another host.
    response = await (from.fetch ?? fetch)(url, { redirect: 'error', ...init });
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new Error(`Cannot reach ${name}. Check that it is running and that you are online.`);
  }
  if (response.ok) return response;
  const body = await response.text().catch(() => '');
  let detail: unknown = body.slice(0, 300);
  try {
    const json = JSON.parse(body);
    detail = json.error?.message ?? json.error ?? json.message ?? detail;
  } catch {
    // not JSON
  }
  const hint =
    response.status === 401 || response.status === 403 ? ' Check the saved API key.'
    : response.status === 402 ? ' This model needs credit.'
    : response.status === 429 ? ' Rate limit reached; wait or pick another model.'
    : '';
  throw new Error(`${name} returned HTTP ${response.status}.${hint}${detail ? ` ${String(detail)}` : ''}`);
}

const getJson = async (from: Connection, url: string, timeout = 15_000): Promise<any> =>
  (await request(from, url, { headers: headersFor(from), signal: AbortSignal.timeout(timeout) })).json();

/**
 * Finds a running LM Studio server. `/api/v0/models` exists only there, so another
 * OpenAI-compatible server on the same port is not mistaken for it.
 */
export async function findLmStudio(fetcher: typeof fetch = fetch, preferred?: string): Promise<{ baseUrl: string; models: LlmModel[] }> {
  for (const baseUrl of new Set([...(preferred ? [preferred] : []), ...LMSTUDIO_URLS])) {
    try {
      const url = `${baseUrl.replace(/\/v1$/, '')}/api/v0/models`;
      const body = await getJson({ provider: 'lmstudio', fetch: fetcher }, url, 1_500);
      if (!Array.isArray(body?.data)) continue;
      const models = body.data
        .filter((m: any) => typeof m?.id === 'string' && m.type !== 'embeddings')
        .map((m: any) => model('lmstudio', m.id, m.id, true));
      return { baseUrl, models };
    } catch {
      // nothing on this port
    }
  }
  throw new Error('Cannot reach LM Studio. Start its local server (Developer tab, or `lms server start`).');
}

export async function listModels(from: Connection): Promise<LlmModel[]> {
  const { provider } = from;
  if (provider === 'lmstudio') return (await findLmStudio(from.fetch, from.baseUrl)).models;
  const base = baseOf(from);

  if (provider === 'ollama') {
    const body = await getJson(from, `${base}/api/tags`, 2_000);
    return (body?.models ?? [])
      .filter((m: any) => typeof m?.name === 'string' && !/embed/i.test(m.name))
      .map((m: any) => model(provider, m.name, m.name, true));
  }

  if (provider === 'openrouter') {
    // Public endpoint: no key is sent.
    const body = await getJson({ ...from, key: null }, `${base}/models`);
    if (!Array.isArray(body?.data)) throw new Error('Unexpected OpenRouter response');
    const zero = (price: unknown) => price !== undefined && price !== null && price !== '' && Number(price) === 0;
    return body.data
      .filter(
        (m: any) =>
          typeof m?.id === 'string' &&
          m.status !== 'deprecated' &&
          Number(m.context_length ?? 0) > 0 &&
          m.top_provider != null &&
          (m.id.endsWith(':free') || (zero(m.pricing?.prompt) && zero(m.pricing?.completion))),
      )
      .map((m: any) => model(provider, m.id, m.name, true));
  }

  if (provider === 'kilo') {
    const body = await getJson(from, `${base}/models`);
    const free: LlmModel[] = (body?.data ?? [])
      // Left out: previews that look like they collect prompts, and a model that only answers with tool calls.
      .filter((m: any) => typeof m?.id === 'string' && m.isFree === true && !/contributor|^stealth\/|\/toolcall/i.test(m.id) && isChatModel(m.id))
      .map((m: any) => ({ ...model(provider, m.id, m.name, true), coding: m.supported_parameters?.includes('tools') === true }));
    return free.sort((a, b) => Number(b.id === 'kilo-auto/free') - Number(a.id === 'kilo-auto/free'));
  }

  if (provider === 'ovh') {
    const body = await getJson(from, `${base}/models`);
    const rank = (id: string) => (/deepseek/i.test(id) ? 0 : /qwen3\.8/i.test(id) ? 1 : 2);
    return (body?.data ?? [])
      .filter((m: any) => typeof m?.id === 'string' && m.max_completion_tokens > 0 && !/guard|translat|summari/i.test(m.id) && isChatModel(m.id))
      .map((m: any) => model(provider, m.id, m.id, true))
      .sort((a: LlmModel, b: LlmModel) => rank(a.id) - rank(b.id));
  }

  const isFreeProvider = ['google', 'groq', 'mistral', 'nvidia', 'pollinations'].includes(provider);
  const query = provider === 'google' ? '?pageSize=200' : provider === 'anthropic' ? '?limit=100' : '';
  const body = await getJson(from, `${base}/models${query}`);
  const found: LlmModel[] =
    provider === 'google'
      ? (body?.models ?? [])
          .filter((m: any) => m?.supportedGenerationMethods?.includes('generateContent'))
          .map((m: any) => model(provider, String(m.name).replace(/^models\//, ''), m.displayName, true))
      : (body?.data ?? []).filter((m: any) => typeof m?.id === 'string').map((m: any) => model(provider, m.id, m.display_name, isFreeProvider));
  const chatModels = found.filter((m) => !NOT_CHAT.test(m.id));
  if (provider === 'nvidia') {
    const rank = (id: string) => (/deepseek/i.test(id) ? 0 : /nemotron/i.test(id) ? 1 : 2);
    return chatModels.sort((a, b) => rank(a.id) - rank(b.id));
  }
  return chatModels;
}

/** Lines of a streaming body. */
async function* lines(response: Response): AsyncGenerator<string> {
  if (!response.body) throw new Error('The provider sent no response stream');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const parts = buffer.split(/\r?\n/);
      buffer = done ? '' : parts.pop()!;
      yield* parts;
      if (done) return;
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}

/** JSON payloads of a Server-Sent Events body. */
async function* events(response: Response): AsyncGenerator<any> {
  for await (const line of lines(response)) {
    if (!line.startsWith('data:')) continue;
    const data = line.slice(5).trim();
    if (data && data !== '[DONE]') yield JSON.parse(data);
  }
}

const errorText = (error: any): string => error?.data?.message ?? error?.message ?? error?.name ?? String(error);

export async function streamChat(req: StreamRequest): Promise<StreamResult> {
  const { provider, modelId, system, messages } = req;
  const name = labelOf(provider);
  if (!req.key && (isCatalog(provider) || ['openrouter', 'google', 'groq', 'mistral', 'nvidia', 'deepseek', 'xai', 'anthropic', 'openai'].includes(provider))) {
    throw new Error(`No API key saved for ${name}. Add one in Settings, then Models.`);
  }

  const limit = AbortSignal.timeout(300_000);
  const signal = req.signal ? AbortSignal.any([req.signal, limit]) : limit;
  const result: StreamResult = { text: '', usage: { input: 0, output: 0 } };
  const push = (text?: string) => {
    if (!text) return;
    result.text += text;
    req.onDelta?.(text);
  };
  const open = async (url: string, body: unknown) => {
    const res = await request(req, url, { method: 'POST', headers: { 'content-type': 'application/json', ...headersFor(req) }, body: JSON.stringify(body), signal });
    const rl = parseRateLimitHeaders(res.headers);
    if (rl) result.rateLimit = rl;
    return res;
  };
  const base = baseOf(req);
  const withSystem = [{ role: 'system', content: system }, ...messages];

  if (provider === 'ollama') {
    for await (const line of lines(await open(`${base}/api/chat`, { model: modelId, messages: withSystem, stream: true }))) {
      if (!line.trim()) continue;
      const chunk = JSON.parse(line);
      if (chunk.error) throw new Error(`${name}: ${chunk.error}`);
      push(chunk.message?.content);
      if (chunk.done) result.usage = { input: chunk.prompt_eval_count ?? 0, output: chunk.eval_count ?? 0 };
    }
  } else if (provider === 'anthropic') {
    const budgetMap: Partial<Record<EffortLevel, number>> = { low: 2048, medium: 8192, high: 16384, max: 32768 };
    const budget = req.effort ? budgetMap[req.effort] : undefined;
    const body: Record<string, unknown> = {
      model: modelId,
      max_tokens: budget ? Math.max(4096, budget + 4096) : 4096,
      system,
      messages,
      stream: true,
      ...(budget ? { thinking: { type: 'enabled', budget_tokens: budget } } : {}),
    };
    for await (const e of events(await open(`${base}/messages`, body))) {
      if (e.type === 'error') throw new Error(`${name}: ${errorText(e.error)}`);
      if (e.type === 'message_start') {
        const u = e.message.usage ?? {};
        result.usage.input = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
      }
      if (e.type === 'content_block_delta') push(e.delta?.text);
      if (e.type === 'message_delta') result.usage.output = e.usage?.output_tokens ?? result.usage.output;
    }
  } else if (provider === 'google') {
    const contents = messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
    const url = `${base}/models/${encodeURIComponent(modelId)}:streamGenerateContent?alt=sse`;
    const geminiBudget: Partial<Record<EffortLevel, number>> = { off: 0, low: 1024, medium: 8192, high: 24576 };
    const thinkingBudget = req.effort ? geminiBudget[req.effort] : undefined;
    const body: Record<string, unknown> = {
      systemInstruction: { parts: [{ text: system }] },
      contents,
      ...(thinkingBudget !== undefined ? { generationConfig: { thinkingConfig: { thinkingBudget } } } : {}),
    };
    for await (const e of events(await open(url, body))) {
      if (e.error) throw new Error(`${name}: ${errorText(e.error)}`);
      for (const part of e.candidates?.[0]?.content?.parts ?? []) if (!part.thought) push(part.text);
      const u = e.usageMetadata;
      if (u) result.usage = { input: u.promptTokenCount ?? 0, output: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0) };
    }
  } else {
    const supportsUsage = !isCatalog(provider) && !['custom', 'llamacpp', 'mistral', 'nvidia', 'deepseek', 'xai'].includes(provider);
    const effortExtra: Record<string, unknown> = {};
    if (req.effort && req.effort !== 'auto' && req.effort !== 'off') {
      if (provider === 'openrouter') {
        effortExtra.reasoning =
          req.effort === 'standard' ? { enabled: false }
          : req.effort === 'deep' ? { effort: 'high' }
          : { effort: req.effort };
      } else if (provider === 'openai') {
        effortExtra.reasoning_effort = req.effort === 'xhigh' ? 'high' : req.effort;
      } else if (provider === 'nvidia' && (req.effort === 'standard' || req.effort === 'deep')) {
        effortExtra.chat_template_kwargs = { enable_thinking: req.effort === 'deep' };
      } else if (provider === 'groq') {
        effortExtra.reasoning_effort = req.effort === 'deep' ? 'high' : req.effort === 'standard' ? 'low' : req.effort;
      }
    }
    // A local model on a small GPU can think for minutes before one word, so it thinks only when asked to.
    if (provider === 'lmstudio') {
      const asked = req.effort && !['auto', 'off', 'minimal', 'standard'].includes(req.effort) ? req.effort : null;
      effortExtra.reasoning_effort = !asked ? 'none' : ['deep', 'xhigh', 'max'].includes(asked) ? 'high' : asked;
    }
    const body = { model: modelId, messages: withSystem, stream: true, ...(supportsUsage ? { stream_options: { include_usage: true } } : {}), ...effortExtra };
    let inThink = false;
    for await (const e of events(await open(`${base}/chat/completions`, body))) {
      if (e.error) throw new Error(`${name}: ${errorText(e.error)}`);
      const delta = e.choices?.[0]?.delta;
      const reasoning: string | undefined = delta?.reasoning_content ?? delta?.reasoning;
      if (reasoning) {
        if (!inThink) {
          push('<think>');
          inThink = true;
        }
        push(reasoning);
      }
      if (delta?.content) {
        if (inThink) {
          push('</think>\n\n');
          inThink = false;
        }
        push(delta.content);
      }
      if (e.usage) {
        result.usage = { input: e.usage.prompt_tokens ?? 0, output: e.usage.completion_tokens ?? 0 };
        if (typeof e.usage.cost === 'number') result.usage.cost = e.usage.cost;
      }
    }
    if (inThink) push('</think>');
  }

  if (!result.text) throw new Error(`${name} returned an empty reply. Try again or pick another model.`);
  return result;
}
