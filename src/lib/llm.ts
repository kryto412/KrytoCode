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

/** A tool the model may call natively (function calling). `parameters` is a JSON Schema object. */
export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

/** A native tool call the model made. `error` is set when its arguments could not be read. */
export interface ToolUse {
  id: string;
  name: string;
  input: Record<string, unknown>;
  error?: string;
}

export interface ToolResult {
  id: string;
  name: string;
  content: string;
  isError?: boolean;
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
  /** Assistant turn: the native tool calls it made. */
  toolUses?: ToolUse[];
  /** User turn: results for the previous assistant turn's tool calls, sent before `content`. */
  toolResults?: ToolResult[];
  /**
   * Assistant turn: the provider's own record of the reply (Anthropic content blocks with thinking
   * signatures, Gemini parts with thought signatures, OpenAI-style reasoning text), sent back as is.
   */
  native?: unknown;
}

export interface Connection {
  provider: LlmProvider;
  key?: string | null;
  baseUrl?: string;
  fetch?: typeof fetch;
}

export type EffortLevel = 'auto' | 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'standard' | 'deep';

/**
 * How a Claude model takes its thinking setting.
 * - 'budget': Claude 4.5 and older. `thinking: {type: 'enabled', budget_tokens}`.
 * - 'adaptive': Claude 4.6 and newer (Opus/Sonnet 4.6+, Opus 4.7/4.8, every Claude 5 model, Fable, Mythos).
 *   `thinking: {type: 'adaptive'}` plus `output_config.effort`; these reject budget_tokens with a 400.
 * Ids we can't read (new names) are treated as adaptive, since every current model takes it.
 */
export type ClaudeThinkingStyle = 'budget' | 'adaptive';

export function claudeVersion(modelId: string): number | null {
  const id = modelId.toLowerCase();
  // claude-opus-4-5, claude-sonnet-4.6, claude-haiku-5-5, anthropic/claude-opus-4.8 ... (a date suffix is not a minor version)
  const m = id.match(/claude-(?:opus|sonnet|haiku)-(\d+)(?:[.-](\d{1,2})(?!\d))?/) ?? id.match(/claude-(\d+)(?:[.-](\d{1,2})(?!\d))?-(?:opus|sonnet|haiku)/);
  if (!m) return null;
  return Number(m[1]) + (m[2] ? Number(m[2]) / 10 : 0);
}

export function claudeThinkingStyle(modelId: string): ClaudeThinkingStyle {
  if (/fable|mythos/i.test(modelId)) return 'adaptive';
  const v = claudeVersion(modelId);
  return v !== null && v < 4.6 ? 'budget' : 'adaptive';
}

/** Effort levels the Anthropic API accepts for a model ('auto' leaves the model's own default). */
export function claudeEffortLevels(modelId: string): EffortLevel[] {
  if (claudeThinkingStyle(modelId) === 'budget') return ['auto', 'low', 'medium', 'high', 'max'];
  const v = claudeVersion(modelId);
  // xhigh arrived with Opus 4.7.
  return v !== null && v < 4.7 ? ['auto', 'low', 'medium', 'high', 'max'] : ['auto', 'low', 'medium', 'high', 'xhigh', 'max'];
}

/** The thinking, effort and max_tokens fields of an Anthropic Messages request. */
export function claudeThinkingParams(modelId: string, effort: EffortLevel | undefined, withTools: boolean): Record<string, unknown> {
  // A tool call carries whole files in write_file, so tool turns get room for them.
  const toolRoom = withTools ? 32_000 : 0;
  if (claudeThinkingStyle(modelId) === 'budget') {
    const budgetMap: Partial<Record<EffortLevel, number>> = { low: 2048, medium: 8192, high: 16384, xhigh: 32768, max: 32768 };
    const budget = effort ? budgetMap[effort] : undefined;
    return {
      max_tokens: Math.max(budget ? budget + 4096 : 4096, toolRoom),
      ...(budget ? { thinking: { type: 'enabled', budget_tokens: budget } } : {}),
    };
  }
  const allowed = claudeEffortLevels(modelId);
  const level = effort === 'xhigh' && !allowed.includes('xhigh') ? 'max' : effort;
  const set = !!level && level !== 'auto' && allowed.includes(level);
  // Thinking counts toward max_tokens and is on by default on Claude 5 models, so leave it room.
  // Requests stream, so a large cap costs nothing unless it is used.
  return {
    max_tokens: set && (level === 'xhigh' || level === 'max') ? 64_000 : 32_000,
    ...(set ? { thinking: { type: 'adaptive' }, output_config: { effort: level } } : {}),
  };
}

export interface StreamRequest extends Connection {
  modelId: string;
  system: string;
  messages: ChatTurn[];
  effort?: EffortLevel;
  /** Native function calling; only for providers where `supportsNativeTools` is true. */
  tools?: ToolSpec[];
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
  /** Native tool calls, when `tools` was sent and the model used them. */
  toolUses?: ToolUse[];
  /** What to put in `ChatTurn.native` when this reply goes back as history. */
  native?: unknown;
}

/** Local servers and OpenCode keep the text-tag tool protocol: small models follow it more reliably. */
const TEXT_TOOL_PROVIDERS = new Set<LlmProvider>(['ollama', 'lmstudio', 'llamacpp', 'opencode']);
export const supportsNativeTools = (provider: LlmProvider): boolean => !TEXT_TOOL_PROVIDERS.has(provider);

/** True when a request failed because the model or endpoint does not take tools, so text tags should be used instead. */
export const isToolsUnsupported = (error: unknown): boolean => {
  const message = error instanceof Error ? error.message : String(error);
  return (
    /HTTP (400|404|422|501)/.test(message) &&
    /tool|function/i.test(message) &&
    /support|no endpoints|not (available|enabled|allowed)|unknown (field|parameter|name)|unrecognized|extra (inputs|fields)/i.test(message)
  );
};

const parseArgs = (raw: string): { input: Record<string, unknown>; error?: string } => {
  if (!raw.trim()) return { input: {} };
  try {
    const value = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value) ? { input: value } : { input: {}, error: 'Tool arguments must be a JSON object' };
  } catch {
    return { input: {}, error: 'The tool arguments were cut off or are not valid JSON; call the tool again' };
  }
};

/** Anthropic Messages API content for one turn. */
function anthropicMessages(messages: ChatTurn[]): unknown[] {
  return messages.map((m) => {
    if (m.role === 'assistant') {
      if (Array.isArray(m.native)) return { role: 'assistant', content: m.native };
      if (!m.toolUses?.length) return { role: 'assistant', content: m.content };
      return {
        role: 'assistant',
        content: [
          ...(m.content ? [{ type: 'text', text: m.content }] : []),
          ...m.toolUses.map((t) => ({ type: 'tool_use', id: t.id, name: t.name, input: t.input })),
        ],
      };
    }
    if (!m.toolResults?.length) return { role: 'user', content: m.content };
    return {
      role: 'user',
      content: [
        ...m.toolResults.map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: r.content || '(empty)', ...(r.isError ? { is_error: true } : {}) })),
        ...(m.content ? [{ type: 'text', text: m.content }] : []),
      ],
    };
  });
}

/** Gemini `contents` for the conversation. */
function geminiContents(messages: ChatTurn[]): unknown[] {
  return messages.map((m) => {
    if (m.role === 'assistant') {
      if (Array.isArray(m.native) && m.native.length) return { role: 'model', parts: m.native };
      return {
        role: 'model',
        parts: [
          ...(m.content || !m.toolUses?.length ? [{ text: m.content }] : []),
          ...(m.toolUses ?? []).map((t) => ({ functionCall: { name: t.name, args: t.input } })),
        ],
      };
    }
    return {
      role: 'user',
      parts: [
        ...(m.toolResults ?? []).map((r) => ({
          functionResponse: {
            ...(r.id.startsWith('gemini-') ? {} : { id: r.id }),
            name: r.name,
            response: r.isError ? { error: r.content } : { result: r.content },
          },
        })),
        ...(m.content || !m.toolResults?.length ? [{ text: m.content }] : []),
      ],
    };
  });
}

/** OpenAI chat-completions messages, with tool calls and `tool` results. */
function openAiMessages(system: string, messages: ChatTurn[], keepReasoning: boolean): unknown[] {
  const out: unknown[] = [{ role: 'system', content: system }];
  for (const m of messages) {
    if (m.role === 'assistant' && m.toolUses?.length) {
      out.push({
        role: 'assistant',
        content: m.content || null,
        ...(keepReasoning && typeof m.native === 'string' && m.native ? { reasoning_content: m.native } : {}),
        tool_calls: m.toolUses.map((t) => ({ id: t.id, type: 'function', function: { name: t.name, arguments: JSON.stringify(t.input) } })),
      });
      continue;
    }
    for (const r of m.role === 'user' ? (m.toolResults ?? []) : []) out.push({ role: 'tool', tool_call_id: r.id, content: r.content || '(empty)' });
    if (m.content || !m.toolResults?.length) out.push({ role: m.role, content: m.content });
  }
  return out;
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
      // Left out: previews that look like they collect prompts, a model that only answers with tool calls, and one that times out or is rate-limited every time (checked 2026-12-09).
      .filter((m: any) => typeof m?.id === 'string' && m.isFree === true && !/contributor|^stealth\/|\/toolcall|^particle-ai\/particle-1:/i.test(m.id) && isChatModel(m.id))
      .map((m: any) => ({ ...model(provider, m.id, m.name, true), coding: m.supported_parameters?.includes('tools') === true }));
    return free.sort((a, b) => Number(b.id === 'kilo-auto/free') - Number(a.id === 'kilo-auto/free'));
  }

  if (provider === 'ovh') {
    const body = await getJson(from, `${base}/models`);
    const rank = (id: string) => (/deepseek/i.test(id) ? 0 : /qwen3\.8/i.test(id) ? 1 : 2);
    return (body?.data ?? [])
      .filter((m: any) => typeof m?.id === 'string' && m.max_completion_tokens > 0 && !/guard|translat|summari|^laguna-xs-2\.1$/i.test(m.id) && isChatModel(m.id))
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
  const tools = req.tools?.length && supportsNativeTools(provider) ? req.tools : undefined;
  const plain = (m: ChatTurn) => ({ role: m.role, content: m.content });
  const withSystem = [{ role: 'system', content: system }, ...messages.map(plain)];

  if (provider === 'ollama') {
    for await (const line of lines(await open(`${base}/api/chat`, { model: modelId, messages: withSystem, stream: true }))) {
      if (!line.trim()) continue;
      const chunk = JSON.parse(line);
      if (chunk.error) throw new Error(`${name}: ${chunk.error}`);
      push(chunk.message?.content);
      if (chunk.done) result.usage = { input: chunk.prompt_eval_count ?? 0, output: chunk.eval_count ?? 0 };
    }
  } else if (provider === 'anthropic') {
    const body: Record<string, unknown> = {
      model: modelId,
      system,
      messages: anthropicMessages(messages),
      stream: true,
      ...claudeThinkingParams(modelId, req.effort, !!tools),
      ...(tools ? { tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })) } : {}),
    };
    // Every content block is kept, so thinking signatures and tool_use ids go back unchanged next turn.
    const blocks: Record<string, any>[] = [];
    const json: string[] = [];
    for await (const e of events(await open(`${base}/messages`, body))) {
      if (e.type === 'error') throw new Error(`${name}: ${errorText(e.error)}`);
      if (e.type === 'message_start') {
        const u = e.message.usage ?? {};
        result.usage.input = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
      }
      if (e.type === 'content_block_start') {
        blocks[e.index] = { ...e.content_block };
        json[e.index] = '';
      }
      if (e.type === 'content_block_delta') {
        const block = blocks[e.index];
        const d = e.delta ?? {};
        if (d.type === 'text_delta' || (d.text && !d.type)) {
          push(d.text);
          if (block) block.text = (block.text ?? '') + d.text;
        } else if (d.type === 'input_json_delta') json[e.index] = (json[e.index] ?? '') + (d.partial_json ?? '');
        else if (d.type === 'thinking_delta' && block) block.thinking = (block.thinking ?? '') + (d.thinking ?? '');
        else if (d.type === 'signature_delta' && block) block.signature = (block.signature ?? '') + (d.signature ?? '');
      }
      if (e.type === 'message_delta') result.usage.output = e.usage?.output_tokens ?? result.usage.output;
    }
    if (tools) {
      const kept = blocks.filter(Boolean).filter((b) => b.type !== 'text' || b.text);
      for (const [i, b] of blocks.entries()) {
        if (b?.type !== 'tool_use') continue;
        const { input, error } = parseArgs(json[i] ?? '');
        b.input = input;
        (result.toolUses ??= []).push({ id: b.id, name: b.name, input, ...(error ? { error } : {}) });
      }
      result.native = kept;
    }
  } else if (provider === 'google') {
    const contents = geminiContents(messages);
    const url = `${base}/models/${encodeURIComponent(modelId)}:streamGenerateContent?alt=sse`;
    const geminiBudget: Partial<Record<EffortLevel, number>> = { off: 0, low: 1024, medium: 8192, high: 24576 };
    const thinkingBudget = req.effort ? geminiBudget[req.effort] : undefined;
    const body: Record<string, unknown> = {
      systemInstruction: { parts: [{ text: system }] },
      contents,
      ...(thinkingBudget !== undefined ? { generationConfig: { thinkingConfig: { thinkingBudget } } } : {}),
      ...(tools ? { tools: [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })) }] } : {}),
    };
    // Parts go back as received: thinking models attach a thoughtSignature that must be returned.
    const parts: Record<string, any>[] = [];
    for await (const e of events(await open(url, body))) {
      if (e.error) throw new Error(`${name}: ${errorText(e.error)}`);
      for (const part of e.candidates?.[0]?.content?.parts ?? []) {
        if (!part.thought) push(part.text);
        const last = parts.at(-1);
        const plainText = (p: Record<string, any>) => typeof p.text === 'string' && !p.thought && !p.thoughtSignature && Object.keys(p).length === 1;
        if (last && plainText(last) && plainText(part)) last.text += part.text;
        else parts.push({ ...part });
        if (part.functionCall) {
          const call = part.functionCall;
          const args = call.args && typeof call.args === 'object' && !Array.isArray(call.args) ? call.args : {};
          (result.toolUses ??= []).push({ id: call.id ?? `gemini-${result.toolUses?.length ?? 0}`, name: call.name, input: args });
        }
      }
      const u = e.usageMetadata;
      if (u) result.usage = { input: u.promptTokenCount ?? 0, output: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0) };
    }
    if (tools) result.native = parts;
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
    const body = {
      model: modelId,
      messages: openAiMessages(system, messages, provider === 'deepseek'),
      stream: true,
      ...(supportsUsage ? { stream_options: { include_usage: true } } : {}),
      ...effortExtra,
      ...(tools ? { tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })) } : {}),
    };
    let inThink = false;
    let reasoningText = '';
    const calls: { id: string; name: string; args: string }[] = [];
    for await (const e of events(await open(`${base}/chat/completions`, body))) {
      if (e.error) throw new Error(`${name}: ${errorText(e.error)}`);
      const delta = e.choices?.[0]?.delta;
      for (const [n, t] of (Array.isArray(delta?.tool_calls) ? delta.tool_calls : []).entries()) {
        const slot = (calls[typeof t.index === 'number' ? t.index : n] ??= { id: '', name: '', args: '' });
        if (t.id) slot.id = t.id;
        if (t.function?.name) slot.name += t.function.name;
        if (t.function?.arguments) slot.args += typeof t.function.arguments === 'string' ? t.function.arguments : JSON.stringify(t.function.arguments);
      }
      const reasoning: string | undefined = delta?.reasoning_content ?? delta?.reasoning;
      if (reasoning) reasoningText += reasoning;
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
    if (tools) {
      for (const [i, c] of calls.entries()) {
        if (!c?.name) continue;
        const { input, error } = parseArgs(c.args);
        (result.toolUses ??= []).push({ id: c.id || `call_${i}`, name: c.name, input, ...(error ? { error } : {}) });
      }
      if (reasoningText) result.native = reasoningText;
    }
  }

  if (!result.text && !result.toolUses?.length) throw new Error(`${name} returned an empty reply. Try again or pick another model.`);
  return result;
}
