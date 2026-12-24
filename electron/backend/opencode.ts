// Bundles the user's local `opencode serve` as a zero-key backend of free models.
// Routes verified against opencode v2.4.3 (GET /openapi.json): /api/model, /api/session, /api/session/{id}/prompt, /api/event (SSE).
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import type { ModelInfo } from '../../src/types/ipc.js';
import type { Completion, CompletionRequest } from './providers.js';
import { ModelHealth } from './health.js';
import { retellIdentity } from '../../src/lib/failover.js';

export const OPENCODE_PORT = 4096;
const START_TIMEOUT_MS = 10_000;

/**
 * Order of preference when the user has not picked a model, and the fallback order.
 * The first five are the proven defaults; the rest are ordered by reply speed in a live check on 2026-12-07
 * (opencode v2.4.3). Tidepool answered "Model is unavailable" then, so it goes last. New free models still appear, after these.
 */
export const PREFERRED_FREE = [
  'big-pickle',
  'flint-40b-free',
  'mimo-v2.6-flash-free',
  'deepseek-v4.1-flash-free',
  'seaglass-alpha-free',
  'nemotron-3.5-lightning-free',
  'nemotron-3.5-super-vl-free',
  'iceman-free',
  'hy4-flash-free',
  'subq-savant-1.4-free',
  'tinsel-alpha-free',
  'tidepool-alpha-free',
];

const LOG_FILE = path.join(homedir(), '.krytocode', 'backend.log');
export function log(line: string): void {
  try {
    mkdirSync(path.dirname(LOG_FILE), { recursive: true });
    appendFileSync(LOG_FILE, `${new Date().toISOString()} ${line}\n`);
  } catch {
    // logging must never break the app
  }
}

/** Real binary locations on Windows, most specific first. */
export function findOpenCode(): string | null {
  const candidates: string[] = [];
  try {
    const found = execFileSync(process.platform === 'win32' ? 'where.exe' : 'which', ['opencode'], { encoding: 'utf8', windowsHide: true, timeout: 4000, stdio: ['ignore', 'pipe', 'ignore'] });
    candidates.push(...found.split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
  } catch {
    // not on PATH
  }
  const appData = process.env.APPDATA ?? '';
  const local = process.env.LOCALAPPDATA ?? '';
  candidates.push(
    path.join(appData, 'npm', 'opencode.cmd'),
    path.join(homedir(), '.opencode', 'bin', 'opencode.exe'),
    path.join(local, 'Programs', 'ai.opencode.desktop', 'resources', 'opencode-cli.exe'),
    path.join(local, 'opencode', 'opencode.exe'),
  );
  return candidates.find((c) => c && existsSync(c)) ?? null;
}

export const OPENCODE_ACCOUNTS = ['github-copilot', 'openai'] as const;

/** OpenCode runs the sign-in in its own terminal; KrytoCode never sees the credential. */
export function openCodeLogin(account: string): { ok: boolean; error?: string } {
  if (!(OPENCODE_ACCOUNTS as readonly string[]).includes(account)) return { ok: false, error: 'Unknown account type' };
  const bin = findOpenCode();
  if (!bin) return { ok: false, error: 'OpenCode is not installed. Install it from opencode.ai, then try again.' };
  if (process.platform !== 'win32') return { ok: false, error: `Run this in a terminal: "${bin}" auth login ${account}` };
  // `account` comes from the fixed list above.
  spawn('cmd.exe', ['/d', '/s', '/c', `"start "OpenCode sign in" cmd /k ""${bin}" auth login ${account}""`], { windowsVerbatimArguments: true, stdio: 'ignore', detached: true }).unref();
  return { ok: true };
}

/** A model-side failure; `kind` is OpenCode's error type, e.g. provider.free-limit. */
export class ModelError extends Error {
  constructor(readonly kind: string, message: string) {
    super(message);
  }
}

/**
 * Chat only: nothing runs. OpenCode's free models answer "Free usage limit reached" to a request that lists
 * no tool at all, so `read` stays listed; each use of it has to ask, and KrytoCode always says no.
 */
export const CHAT_PERMISSIONS = [
  { action: '*', resource: '*', effect: 'deny' },
  { action: 'read', resource: '*', effect: 'ask' },
] as const;
const NO_TOOLS = 'No built-in tools are available in this chat. Answer in plain text.';
const MAX_TOOL_ASKS = 3;

interface OcModel {
  id: string;
  providerID?: string;
  type?: string;
  name?: string;
  enabled?: boolean;
  cost?: { input: number; output: number }[];
}

/** OpenCode's own models have bare ids; ones from the user's connected accounts are `provider/model`. */
export function modelRef(id: string): { providerID: string; id: string } {
  const cut = id.indexOf('/');
  return cut < 0 ? { providerID: 'opencode', id } : { providerID: id.slice(0, cut), id: id.slice(cut + 1) };
}

/** KrytoCode reaches these itself, or they are OpenCode's own list. */
const SKIP_PROVIDERS = new Set(['opencode', 'lmstudio', 'ollama']);
/** Models their own provider says are gone: OpenCode still lists them, but every request fails (checked 2026-12-09). */
const RETIRED = /^(tinsel-alpha-free|tidepool-alpha-free|gemini-2\.5-flash-lite)$/;
/** Google's free tier has no quota for these, so every request fails on a free key (checked 2026-12-09). */
const NO_FREE_QUOTA = /(^|-)pro(-|$)|neon|carbon/;
const NOT_FOR_CHAT = /deep-research|robotics|embed|tts|image|audio|live|veo|imagen|lyria|computer-use/i;

/**
 * Models of the providers the user has signed in to inside OpenCode. Listed models without a saved
 * credential are left out: OpenCode lists them whether or not they can answer.
 */
export function connectedModels(all: OcModel[], credentials: { integrationID?: string; active?: boolean }[], isDown: (id: string) => boolean = () => false): ModelInfo[] {
  const signedIn = new Set(credentials.filter((c) => c.active !== false && c.integrationID).map((c) => c.integrationID));
  const version = (id: string) => Number(/\d+(\.\d+)?/.exec(id)?.[0] ?? 0);
  // Flash-lite answers when the bigger models are busy or out of free quota, so it leads; rolling aliases before fixed versions.
  const order = [/flash-lite-latest$/, /flash-latest$/, /flash-lite$/, /flash$/, /flash/];
  const rank = (id: string) => {
    const i = order.findIndex((pattern) => pattern.test(id));
    return i < 0 ? order.length : i;
  };
  return all
    .filter((m) => m.providerID && signedIn.has(m.providerID) && !SKIP_PROVIDERS.has(m.providerID))
    .filter((m) => m.enabled !== false && (!m.type || m.type === 'chat') && !NOT_FOR_CHAT.test(m.id) && !RETIRED.test(m.id) && !(m.providerID === 'google' && NO_FREE_QUOTA.test(m.id)))
    // Models resting after recent failures go last, so they are neither the default nor an early fallback.
    .sort((a, b) => Number(isDown(`${a.providerID}/${a.id}`)) - Number(isDown(`${b.providerID}/${b.id}`)) || rank(a.id) - rank(b.id) || version(b.id) - version(a.id))
    .map((m) => ({
      provider: 'opencode',
      id: `${m.providerID}/${m.id}`,
      name: `${m.name ?? m.id} (your ${m.providerID} account)`,
      // Google keys have a free tier, as with the direct provider; anything else may bill.
      free: m.providerID === 'google',
      local: false,
      coding: true,
    }));
}

export class OpenCodeBackend {
  private child: ChildProcess | null = null;
  private starting: Promise<void> | null = null;
  private port = OPENCODE_PORT;
  private password = '';
  ready = false;
  private freeIds: string[] = [];
  private connectedIds: string[] = [];
  /** Display names by model id, so a fallback can be told which model it is. */
  private names = new Map<string, string>();
  lastError: string | null = null;

  /** Which models answered lately; a failed one rests before it is tried again as a fallback. */
  constructor(private readonly cwd: string, private readonly health: ModelHealth = new ModelHealth()) {}

  private isDown = (modelId: string) => this.health.isDown('opencode', modelId);

  private get base() {
    return `http://127.0.0.1:${this.port}`;
  }

  private headers(): Record<string, string> {
    return { 'content-type': 'application/json', authorization: `Basic ${Buffer.from(`opencode:${this.password}`).toString('base64')}` };
  }

  private async api<T>(route: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(this.base + route, { ...init, headers: { ...this.headers(), ...(init.headers as Record<string, string> | undefined) } });
    if (!res.ok) throw new Error(`OpenCode ${route} failed (${res.status}) ${(await res.text()).slice(0, 160)}`);
    return ((await res.json()) as { data: T }).data;
  }

  /** Idempotent; safe to call from every request. */
  start(): Promise<void> {
    if (this.ready && this.child && this.child.exitCode === null) return Promise.resolve();
    this.starting ??= this.boot().finally(() => (this.starting = null));
    return this.starting;
  }

  private async healthy(): Promise<boolean> {
    try {
      const res = await fetch(`${this.base}/api/info`, { headers: this.headers(), signal: AbortSignal.timeout(1500) });
      return res.ok;
    } catch {
      return false;
    }
  }

  private async boot(): Promise<void> {
    this.ready = false;
    const bin = findOpenCode();
    if (!bin) {
      this.lastError = 'OpenCode is not installed (looked on PATH, %APPDATA%\\npm, ~/.opencode/bin and OpenCode Desktop)';
      log(`start failed: ${this.lastError}`);
      throw new Error(this.lastError);
    }
    mkdirSync(this.cwd, { recursive: true });
    for (let port = OPENCODE_PORT; port < OPENCODE_PORT + 5; port++) {
      this.port = port;
      this.password = `kc${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
      log(`spawning ${bin} serve --port ${port}`);
      const child = spawn(`"${bin}" serve --port ${port}`, {
        shell: true,
        cwd: this.cwd,
        windowsHide: true,
        env: { ...process.env, OPENCODE_SERVER_PASSWORD: this.password },
      });
      this.child = child;
      let output = '';
      const printed = (chunk: Buffer) => {
        output += chunk.toString('utf8');
        // The server prints the password it really uses; trust that over our own.
        const m = /server password\s+(\S+)/.exec(output);
        if (m) this.password = m[1];
      };
      child.stdout?.on('data', printed);
      child.stderr?.on('data', printed);
      child.on('exit', (code) => {
        log(`opencode exited code=${code}\n${output.slice(-500)}`);
        this.ready = false;
      });

      const deadline = Date.now() + START_TIMEOUT_MS;
      while (Date.now() < deadline && child.exitCode === null) {
        await new Promise((r) => setTimeout(r, 250));
        if (/server listening/.test(output) && (await this.healthy())) {
          this.ready = true;
          this.lastError = null;
          log(`opencode ready on :${port}`);
          return;
        }
      }
      child.kill();
      log(`port ${port} not usable: ${output.slice(-300)}`);
    }
    this.lastError = 'OpenCode did not start within 10s';
    throw new Error(this.lastError);
  }

  stop(): void {
    this.ready = false;
    if (this.child && this.child.exitCode === null && this.child.pid) {
      try {
        if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(this.child.pid), '/T', '/F'], { windowsHide: true, timeout: 4000 });
        else this.child.kill();
      } catch {
        // already gone
      }
    }
  }

  /** Forgets what was learned about models, so the next start reads new sign-ins. */
  restart(): void {
    this.stop();
    this.freeIds = [];
    this.connectedIds = [];
  }

  /** Free models first, in preferred order. */
  async models(): Promise<ModelInfo[]> {
    await this.start();
    // Right after boot the server answers from a small bundled snapshot whose zero-cost entries are not routable;
    // the live catalog (with the real `-free` models) lands a few seconds later, so wait for it.
    const isFree = (m: OcModel) => m.enabled !== false && !RETIRED.test(m.id) && (/-free$/.test(m.id) || m.id === 'big-pickle');
    let free: OcModel[] = [];
    for (let attempt = 0; attempt < 60 && !free.length; attempt++) {
      if (attempt) await new Promise((r) => setTimeout(r, 250));
      free = (await this.api<OcModel[]>('/api/model?providerID=opencode')).filter(isFree);
    }
    if (!free.length) log('OpenCode listed no free models after 15s');
    // Models resting after recent failures go last.
    const rank = (id: string) => {
      const i = PREFERRED_FREE.indexOf(id);
      return (i < 0 ? PREFERRED_FREE.length : i) + (this.isDown(id) ? 100 : 0);
    };
    this.freeIds = free.map((m) => m.id).sort((a, b) => rank(a) - rank(b));
    const own: ModelInfo[] = free
      .sort((a, b) => rank(a.id) - rank(b.id))
      .map((m) => ({ provider: 'opencode', id: m.id, name: m.name ?? m.id, free: true, local: false, coding: true }));
    const connected = await this.connected().catch((error) => {
      log(`could not read OpenCode's connected providers: ${error instanceof Error ? error.message : String(error)}`);
      return [];
    });
    this.connectedIds = connected.map((m) => m.id);
    for (const m of [...connected, ...own]) this.names.set(m.id, m.name.replace(/ \(your \S+ account\)$/, ''));
    // The user's own accounts lead: the shared free models run out of quota.
    return [...connected, ...own];
  }

  private async connected(): Promise<ModelInfo[]> {
    // Only the provider name and state are read; the credential itself stays inside OpenCode.
    const credentials = await this.api<{ integrationID?: string; active?: boolean }[]>('/api/credential');
    if (!credentials.length) return [];
    return connectedModels(await this.api<OcModel[]>('/api/model'), credentials.map(({ integrationID, active }) => ({ integrationID, active })), this.isDown);
  }

  /**
   * One streamed reply. If the chosen free model is rate-limited or unavailable before any text arrives,
   * the next free model answers instead, so the user still gets a reply without a key.
   */
  async complete(request: CompletionRequest): Promise<Completion> {
    await this.start();
    if (!this.freeIds.length) await this.models().catch(() => []);
    const upstream = modelRef(request.modelId).providerID;
    // A connected account falls back only within itself, to two of its flash models.
    const pool = upstream === 'opencode' ? this.freeIds : this.connectedIds.filter((id) => id.startsWith(`${upstream}/`) && /flash/.test(id));
    const others = request.strict ? [] : pool.filter((id) => id !== request.modelId && !this.isDown(id)).slice(0, upstream === 'opencode' ? pool.length : 2);
    const order = [request.modelId, ...others];
    let lastError: unknown;
    for (const modelId of order) {
      let streamed = false;
      try {
        const switched = modelId !== request.modelId;
        const note = switched ? `_${request.modelId} was unavailable, so ${modelId} answered._\n\n` : '';
        // The prompt names the model that was chosen; the one answering in its place must hear its own name.
        const system = switched ? retellIdentity(request.system, this.names.get(modelId) ?? modelId) : request.system;
        const result = await this.once({ ...request, modelId, system, onDelta: (d) => (!streamed && note && request.onDelta?.(note), (streamed = true), request.onDelta?.(d)) });
        this.health.succeeded('opencode', modelId);
        return switched ? { ...result, usage: { ...result.usage, modelId } } : result;
      } catch (error) {
        lastError = error;
        // Any model-side failure before the first token means another free model may still answer.
        // A hang or empty reply is the model's fault too; the server itself failing is not.
        const modelSide = error instanceof ModelError || (error instanceof Error && /empty reply|timed? ?out|timeout/i.test(error.message));
        if (modelSide && !request.signal?.aborted) this.health.failed('opencode', modelId, (error as Error).message);
        if (!(error instanceof ModelError) || streamed || request.signal?.aborted) throw error;
        log(`${modelId} unavailable (${error.kind}), trying next free model`);
      }
    }
    if (request.strict && lastError instanceof ModelError) {
      throw new Error(`${request.modelId} failed (${lastError.kind}): ${lastError.message}. Failover is off, so no other model was tried.`);
    }
    const what = upstream === 'opencode' ? 'All OpenCode free models are' : `Your ${upstream} account in OpenCode is`;
    throw lastError instanceof Error ? new Error(`${what} unavailable right now. Last error: ${lastError.message}`) : lastError;
  }

  private async once({ modelId, system, prompt, history = [], signal, onDelta }: CompletionRequest): Promise<Completion> {
    const session = await this.api<{ id: string }>('/api/session', {
      method: 'POST',
      body: JSON.stringify({ model: modelRef(modelId), permissions: CHAT_PERMISSIONS }),
      signal,
    });
    const sse = new AbortController();
    const stop = () => {
      sse.abort();
      void fetch(`${this.base}/api/session/${session.id}/interrupt`, { method: 'POST', headers: this.headers() }).catch(() => {});
    };
    signal?.addEventListener('abort', stop, { once: true });

    let text = '';
    const usage = { input: 0, output: 0 };
    try {
      const events = await fetch(`${this.base}/api/event`, { headers: this.headers(), signal: sse.signal });
      if (!events.ok || !events.body) throw new Error(`OpenCode event stream failed (${events.status})`);
      const transcript = [...history, { role: 'user' as const, content: prompt }].map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`).join('\n\n');
      const body = history.length ? `Conversation so far:\n\n${transcript}\n\nReply to the last User message only.` : prompt;
      const done = this.readEvents(events.body, session.id, (delta) => ((text += delta), onDelta?.(delta)), usage);
      await this.api(`/api/session/${session.id}/prompt`, { method: 'POST', body: JSON.stringify({ text: `${system ? `${system}\n\n` : ''}Do not use your built-in tools.\n\n${body}` }), signal });
      await done;
      if (!text.trim()) throw new Error('OpenCode returned an empty reply');
      return { text, usage };
    } catch (error) {
      if (signal?.aborted) return { text, usage };
      log(`stream error (${modelId}): ${error instanceof Error ? error.message : String(error)}`);
      throw error;
    } finally {
      signal?.removeEventListener('abort', stop);
      sse.abort();
      void fetch(`${this.base}/api/session/${session.id}`, { method: 'DELETE', headers: this.headers() }).catch(() => {});
    }
  }

  private async readEvents(body: ReadableStream<Uint8Array>, sessionID: string, onText: (delta: string) => void, usage: { input: number; output: number }): Promise<void> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let retries = 0;
    let asks = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) throw new Error('OpenCode event stream closed early');
      buffer += decoder.decode(value, { stream: true });
      let cut: number;
      while ((cut = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 2);
        const data = frame.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('');
        if (!data) continue;
        let event: { type?: string; data?: { id?: string; sessionID?: string; delta?: string; error?: { type?: string; message?: string }; tokens?: { input: number; output: number } } };
        try {
          event = JSON.parse(data);
        } catch {
          continue;
        }
        if (event.data?.sessionID !== sessionID) continue;
        switch (event.type) {
          case 'permission.asked':
            if (++asks > MAX_TOOL_ASKS) throw new ModelError('tools', 'OpenCode: the model kept asking for tools instead of answering');
            await fetch(`${this.base}/api/session/${sessionID}/permission/${event.data.id}/reply`, {
              method: 'POST',
              headers: this.headers(),
              body: JSON.stringify({ decision: 'reject', message: NO_TOOLS }),
            });
            break;
          case 'session.text.delta':
            if (event.data.delta) onText(event.data.delta);
            break;
          case 'session.usage.updated':
            if (event.data.tokens) Object.assign(usage, { input: event.data.tokens.input, output: event.data.tokens.output });
            break;
          case 'session.retry.scheduled':
            // OpenCode keeps retrying a busy model for most of a minute; another model is quicker.
            if (++retries < 2) break;
            throw new ModelError(event.data.error?.type ?? 'provider.internal', `OpenCode: ${event.data.error?.message ?? 'the model keeps failing'}`);
          case 'session.execution.succeeded':
            return;
          case 'session.execution.failed':
          case 'session.step.failed':
            throw new ModelError(event.data.error?.type ?? 'unknown', `OpenCode: ${event.data.error?.message ?? JSON.stringify(event.data).slice(0, 200)}`);
        }
      }
    }
  }
}
