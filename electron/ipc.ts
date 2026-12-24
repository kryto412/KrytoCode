// Registers every IPC handler. Each one checks the sender and validates its arguments.
import { app, BrowserWindow, clipboard, dialog, ipcMain, safeStorage, shell, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import type { AgentPermission, AgentRun, ApprovalRequest, AutomationInput, ChatRequest, ConfigView, EffortLevel, McpServerSpec, ModelCheckResult, ModelRef, ModelsView, NewTask, OrchestratePlan, ProviderId, QuestionRequest, QuickAskPayload, RunOptions, Usage } from '../src/types/ipc.js';

const EFFORTS = new Set<EffortLevel>(['auto', 'off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'standard', 'deep']);
// Instructions carry project rules (up to 40k characters) and the user's skills, so the cap matches a message's.
const MAX_INSTRUCTIONS = 200_000;
import { matchesAllowed, type ToolContext } from './backend/agent.js';
import { checkModels } from './backend/modelCheck.js';
import { ProviderCatalog } from './backend/catalog.js';
import { CheckpointManager } from './backend/checkpoints.js';
import { Automations } from './backend/automations.js';
import { assertProvider, assertText, Config } from './backend/config.js';
import { ensureLmStudio } from './backend/lmstudio.js';
import { LocalHub } from './backend/localHub.js';
import { ModelRegistry, type Fetch } from './backend/models.js';
import { listModels } from '../src/lib/llm.js';
import { McpManager } from './backend/mcp.js';
import { Orchestrator } from './backend/orchestrator.js';
import { complete, type Complete } from './backend/providers.js';
import { ModelHealth, withHealth } from './backend/health.js';
import { log, OpenCodeBackend, openCodeLogin } from './backend/opencode.js';
import { openRouterQuota, QuotaTracker } from './backend/quota.js';
import { waitForOAuthCode } from './backend/oauth.js';
import { Pictures } from './backend/pictures.js';
import { detectPreview, PreviewServer } from './backend/preview.js';
import { SymbolIndexer } from './backend/symbols.js';
import { TaskRunner } from './backend/tasks.js';
import { assertCheckCommand, resolveCheck, runCheck } from './backend/verify.js';
import { checkoutBranch, createWorktree, listBranches, listWorktrees, mergeWorktree, removeWorktree } from './backend/worktrees.js';
import { chosenSkills, injectedSize, scanSkills, skillContext } from './backend/skills.js';
import { readProjectRules } from './backend/rules.js';
import { Vault } from './backend/vault.js';
import { assertThreadId, ChatStore } from './backend/chats.js';

/** One name per folder: Windows paths differ only in case. */
const folderKey = (dir: string) => (process.platform === 'win32' ? path.resolve(dir).toLowerCase() : path.resolve(dir));

export interface IpcOptions {
  dataDir: string;
  /** Only frames loaded from this URL may call the handlers. */
  appUrl: string;
  setTitlebarTheme?(color: string, symbolColor: string): void;
  complete?: Complete;
  fetch?: Fetch;
  /** For tests: how often automations look for due runs, and the clock they go by. */
  automationTimer?: { everyMs?: number; now?(): number };
  quickAsk?: {
    hide(): void;
    openInMain(payload: QuickAskPayload): void;
    setShortcut(accelerator: string): { ok: boolean; error?: string };
  };
}

function modelRef(value: unknown): ModelRef {
  const ref = (value ?? {}) as Partial<ModelRef>;
  return { provider: assertProvider(ref.provider), modelId: assertText(ref.modelId, 'model id') };
}

function orchestratePlan(value: unknown): OrchestratePlan {
  const plan = (value ?? {}) as Partial<Record<keyof OrchestratePlan, unknown>>;
  const list = (refs: unknown) => (Array.isArray(refs) ? refs.slice(0, 5).map(modelRef) : []);
  return { planner: list(plan.planner), advisor: list(plan.advisor), reader: list(plan.reader), workers: list(plan.workers) };
}

/** Returns `refresh`, which the app calls once at startup to detect and sync models. */
export function registerIpc({ dataDir, appUrl, complete: completeWith = complete, fetch: fetcher = fetch, automationTimer, quickAsk, setTitlebarTheme }: IpcOptions) {
  const config = new Config(dataDir, [path.join(dataDir, 'skills'), path.join(homedir(), '.claude', 'skills')]);
  const vault = new Vault(dataDir, safeStorage);
  const quota = new QuotaTracker(dataDir, () => config.data.budgets);
  const registry = new ModelRegistry(dataDir, fetcher);
  const localHub = new LocalHub(fetcher);
  const catalog = new ProviderCatalog(dataDir, fetcher);
  quota.extraProviders = () => config.providerIds().filter((id) => id.startsWith('md:'));
  const checkpoints = new CheckpointManager();
  const symbols = new SymbolIndexer();
  quota.register(openRouterQuota(() => vault.get('openrouter'), fetcher));
  const health = new ModelHealth(dataDir);
  app?.on?.('will-quit', () => health.flush());
  const opencode = new OpenCodeBackend(path.join(dataDir, 'opencode-workspace'), health);
  // OpenCode free models need no key; every other provider keeps its direct BYOK/local path.
  // OpenCode records its own models' health, since it may answer with another free model.
  const route: Complete = (request) => (request.provider === 'opencode' ? opencode.complete(request) : withHealth(health, completeWith)(request));
  const orchestrator = new Orchestrator(config, vault, quota, registry, route);
  const mcp = new McpManager();
  app?.on?.('will-quit', () => void mcp.closeAll());

  const broadcast = (channel: string, payload: unknown) => {
    for (const win of BrowserWindow.getAllWindows()) win.webContents.send(channel, payload);
  };
  const modelsView = (): ModelsView => ({ ...registry.view(), health: health.view() });
  const modelsChanged = () => broadcast('models:changed', modelsView());
  health.onChange = modelsChanged;

  const detectOllama = async () => {
    const found = await registry.detectOllama(config.data.baseUrls.ollama);
    modelsChanged();
    return found;
  };
  /** Settles once the latest LM Studio check, which may be starting its server, is over. */
  let localReady: Promise<unknown> = Promise.resolve();
  const detectLmStudio = () => {
    const check = ensureLmStudio(() => registry.detectLmStudio(config.data.baseUrls.lmstudio)).then((up) => {
      if (!up) registry.clear('lmstudio');
    });
    localReady = check.catch(() => {});
    return check;
  };
  const syncFree = async () => {
    const free = await registry.syncOpenRouterFree();
    modelsChanged();
    return free;
  };
  /** A provider that cannot be reached keeps its cached list; the reason is shown in Settings. */
  const syncProvider = async (provider: ProviderId) => {
    try {
      let problem: string | null = null;
      if (provider === 'opencode') {
        registry.setModels('opencode', await opencode.models());
      } else if (provider === 'ollama') await detectOllama();
      else if (provider === 'lmstudio') await detectLmStudio();
      else if (provider === 'openrouter') await syncFree();
      else if (provider === 'kilo' || provider === 'pollinations' || provider === 'ovh') await registry.syncKeyed(provider, null);
      else if (provider === 'custom') {
        const base = config.data.baseUrls.custom;
        const manual = config.data.customProvider?.modelId;
        if (base) await registry.syncKeyed(provider, vault.get(provider), base, () => config.data.baseUrls.custom === base, manual);
      } else if (provider.startsWith('md:')) {
        // Only the model list is refreshed; the address stays the one pinned at connect time.
        if (vault.has(provider)) registry.setModels(provider, (await catalog.find(provider)).models);
      } else {
        const key = vault.get(provider);
        if (key) await registry.syncKeyed(provider, key, undefined, () => vault.has(provider));
      }
      registry.setError(provider, problem);
    } catch (error) {
      if (provider === 'opencode') log(`model sync failed: ${error instanceof Error ? error.message : String(error)}`);
      registry.setError(provider, error instanceof Error ? error.message : String(error));
    }
    modelsChanged();
  };
  const refresh = async () => {
    await Promise.all(config.providerIds().map(syncProvider));
    return modelsView();
  };

  const runOptions = (value: unknown): RunOptions => {
    if (value === undefined) return {};
    if (typeof value !== 'object' || !value) throw new Error('Invalid options');
    const { agentId, model, permission } = value as RunOptions;
    return {
      agentId: agentId === undefined ? undefined : assertText(agentId, 'agent id', 40),
      model: model === undefined ? undefined : { provider: assertProvider(model.provider), modelId: assertText(model.modelId, 'model id') },
      permission: permission === 'read' ? 'read' : undefined,
    };
  };

  const view = (): ConfigView => ({ ...structuredClone(config.data), keys: vault.summary() });

  const handle = (channel: string, fn: (...args: any[]) => unknown) => {
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
      if (event.senderFrame?.url.split(/[?#]/)[0] !== appUrl) throw new Error('Untrusted sender');
      return fn(...args, event);
    });
  };

  handle('config:get', view);
  handle('config:set-agent', (agentId, patch) => (config.setAgent(agentId, patch), view()));
  handle('config:set-base-url', async (provider, url) => {
    const id = assertProvider(provider);
    config.setBaseUrl(id, url);
    vault.delete(id); // a saved key must not follow to a new host
    registry.clear(id);
    await syncProvider(id);
    return view();
  });
  handle('config:set-budget', (provider, budget) => (config.setBudget(assertProvider(provider), budget), view()));

  handle('config:remove-allowed-command', (workspaceDir, pattern) => (config.removeAllowedCommand(workspaceDir, pattern), view()));
  handle('config:set-local-first', (enabled) => (config.setLocalFirst(enabled), view()));
  handle('config:set-custom-provider', async (input) => {
    const next = config.parseCustomProvider(input);
    const { key: typed, removeKey } = input as { key?: unknown; removeKey?: unknown };
    const fresh = typeof typed === 'string' && typed.trim() ? assertText(typed, 'API key', 500) : null;
    // A saved key stays only while the address is the same: it must never follow to a new host.
    const kept = removeKey !== true && config.data.baseUrls.custom === next.baseUrl ? vault.get('custom') : null;
    const key = fresh ?? kept;
    let verified = true;
    try {
      await listModels({ provider: 'custom', key, baseUrl: next.baseUrl, fetch: fetcher });
    } catch (error) {
      // A refused key is never saved. Without a model list, a typed model id is the only way to use the endpoint.
      if (!next.modelId || /HTTP 40[13]\b/.test(String(error))) throw error;
      verified = false;
    }
    config.setCustomProvider(input);
    if (key) vault.set('custom', key);
    else vault.delete('custom');
    await syncProvider('custom');
    return { config: view(), models: modelsView(), verified };
  });

  handle('local:status', () => localHub.status());
  handle('local:hf-search', (query) => localHub.searchHf(assertText(query, 'search query', 120)));
  handle('local:download', (modelId, filename, url) =>
    localHub.download(assertText(modelId, 'model id', 160), assertText(filename, 'filename', 200), assertText(url, 'url', 500), (progress) =>
      broadcast('local:download-progress', progress),
    ),
  );
  handle('local:cancel-download', (filename) => localHub.cancelDownload(assertText(filename, 'filename', 200)));
  handle('local:load', async (filename) => {
    const name = assertText(filename, 'filename', 200);
    registry.clear('llamacpp');
    const res = await localHub.load(name);
    if (res.ok) registry.setLocalLoaded(name);
    modelsChanged();
    return res;
  });
  handle('local:unload', async () => {
    const status = await localHub.unload();
    registry.clear('llamacpp');
    modelsChanged();
    return status;
  });

  handle('agents:create', (input) => (config.createAgent(input), view()));
  handle('agents:remove', (agentId) => (config.removeAgent(agentId), view()));

  /** NVIDIA lists its models to anyone, so only a one-token reply proves a key. */
  const checkNvidiaKey = async (key: string) => {
    const models = registry.of('nvidia');
    const model = models.find((m) => /nemotron.*nano/i.test(m.id)) ?? models[0];
    if (!model) return;
    const res = await fetcher('https://integrate.api.nvidia.com/v1/chat/completions', {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: model.id, max_tokens: 1, messages: [{ role: 'user', content: 'ok' }] }),
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    });
    if (res.status === 401 || res.status === 403) throw new Error(`HTTP ${res.status}`);
  };

  handle('keys:set', async (provider, key) => {
    const id = assertProvider(provider);
    if (id.startsWith('md:')) throw new Error('Connect catalog providers from the catalog');
    const secret = assertText(key, 'API key', 500);
    if (['ollama', 'lmstudio', 'llamacpp', 'opencode', 'custom', 'kilo', 'pollinations', 'ovh'].includes(id)) throw new Error('This provider does not take a key here');
    // Test first, save only on success, so a bad key never replaces a good one.
    if (id === 'openrouter') {
      // Its model list is public, so the key is checked against the account endpoint.
      const res = await fetcher('https://openrouter.ai/api/v1/auth/key', { headers: { authorization: `Bearer ${secret}` }, redirect: 'error', signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(res.status === 401 || res.status === 403 ? `OpenRouter rejected this key (HTTP ${res.status}).` : `OpenRouter could not check this key (HTTP ${res.status}). Try again.`);
      vault.set(id, secret);
      await syncProvider(id);
    } else {
      try {
        await registry.syncKeyed(id, secret);
        if (id === 'nvidia') await checkNvidiaKey(secret);
      } catch (error) {
        const refused = /HTTP (401|403)\b/.exec(String(error));
        if (!refused) throw error;
        // Nothing was saved, so "check the saved key" would point at the wrong thing.
        registry.clear(id);
        if (vault.has(id)) await syncProvider(id);
        throw new Error(`This key was rejected (HTTP ${refused[1]}). Nothing was saved.`);
      }
      vault.set(id, secret);
      registry.setError(id, null);
      modelsChanged();
    }
    return view();
  });
  handle('keys:delete', (provider) => {
    const id = assertProvider(provider);
    vault.delete(id);
    // The OpenRouter list is public and Ollama needs no key, so both stay.
    if (id !== 'openrouter' && id !== 'ollama' && id !== 'lmstudio') registry.clear(id);
    // Otherwise the next sync would bring a disconnected custom endpoint back.
    if (id === 'custom') config.removeCustomProvider();
    if (id.startsWith('md:')) config.removeCatalogProvider(id);
    modelsChanged();
    return view();
  });

  handle('providers:catalog', async () => (await catalog.list()).map(({ baseUrl: _url, models: _models, ...info }) => info));
  handle('providers:connect', async (provider, key) => {
    const entry = await catalog.find(assertProvider(provider));
    const secret = assertText(key, 'API key', 500);
    const verified = await catalog.checkKey(entry, secret);
    vault.set(entry.id, secret);
    config.addCatalogProvider(entry.id, entry.name, entry.baseUrl);
    registry.setModels(entry.id, entry.models);
    registry.setError(entry.id, null);
    modelsChanged();
    return { config: view(), models: modelsView(), verified };
  });
  handle('providers:opencode-login', (account) => openCodeLogin(String(account)));
  handle('providers:opencode-refresh', async () => {
    opencode.restart();
    await syncProvider('opencode');
    return modelsView();
  });

  handle('models:list', () => modelsView());
  handle('models:refresh', refresh);
  // One model check at a time; its results land in model health, so failed models drop out of the picker.
  let checking: AbortController | null = null;
  handle('models:check', async (items, event: IpcMainInvokeEvent) => {
    if (checking) throw new Error('A check is already running');
    if (!Array.isArray(items) || items.length > 500) throw new Error('Invalid model list');
    const refs = items.map(modelRef);
    checking = new AbortController();
    try {
      return await checkModels(
        refs,
        { complete: route, health, keyFor: (p) => vault.get(p), baseUrlFor: (p) => config.data.baseUrls[p] ?? (p === 'lmstudio' ? registry.lmstudioUrl : undefined) },
        {
          signal: checking.signal,
          onResult: (result: ModelCheckResult, done: number, total: number) => {
            if (!event.sender.isDestroyed()) event.sender.send('models:check-progress', { done, total, result });
          },
        },
      );
    } finally {
      checking = null;
      health.flush();
      modelsChanged();
    }
  });
  handle('models:check-cancel', () => void checking?.abort());
  handle('openrouter:syncFree', syncFree);
  handle('local:detectOllama', detectOllama);

  handle('orchestrator:plan', (prompt, options) => orchestrator.plan(assertText(prompt, 'prompt', 20_000), runOptions(options)));
  handle('orchestrator:run', async (prompt, options) => {
    const trace = await orchestrator.run(assertText(prompt, 'prompt', 20_000), runOptions(options));
    broadcast('quota:changed', await quota.snapshot());
    return trace;
  });

  const running = new Map<string, AbortController>();
  /** Approvals waiting on the user, by approval id. */
  const approvals = new Map<string, { requestId: string; resolve: (ok: boolean) => void; workspaceDir: string; pattern?: string }>();
  const questionsPending = new Map<string, (answers: string[][] | null) => void>();
  const PERMISSIONS = new Set<AgentPermission>(['edit', 'ask', 'read']);
  const mcpServer = (value: unknown): McpServerSpec => {
    const s = (value ?? {}) as McpServerSpec;
    return { name: assertText(s.name, 'MCP server name', 80), command: assertText(s.command, 'MCP server command', 2000) };
  };
  handle('mcp:check', (server, workspaceDir) =>
    mcp.check(mcpServer(server), typeof workspaceDir === 'string' && workspaceDir.trim() ? assertText(workspaceDir, 'workspace path', 500) : homedir()),
  );
  // Returns the error text instead of throwing, so the user sees it without Electron's IPC prefix.
  // Chat history lives in files, not localStorage, so long chats never stop saving.
  const chats = new ChatStore(path.join(dataDir, 'chats'));
  handle('chats:load', () => ({ chats: chats.loadAll(), migrated: chats.migrated }));
  handle('chats:import', (all) => chats.importOnce(all));
  handle('chats:search', (query) => chats.search(query));
  // Saves are one-way so the renderer can still flush them while the window closes.
  const trusted = (event: IpcMainEvent) => event.senderFrame?.url.split(/[?#]/)[0] === appUrl;
  ipcMain.on('chats:save', (event, threadId: unknown, messages: unknown) => {
    if (!trusted(event)) return;
    try {
      chats.save(assertThreadId(threadId), messages);
    } catch (error) {
      log(`chat save failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  });
  ipcMain.on('chats:remove', (event, threadId: unknown) => {
    if (!trusted(event)) return;
    try {
      chats.remove(assertThreadId(threadId));
    } catch (error) {
      log(`chat remove failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  });

  /** Project folders the AI is working in right now, one entry per reply. */
  const agentFolders: string[] = [];
  handle('chat:send', async (id, request, event: IpcMainInvokeEvent) => {
    const requestId = assertText(id, 'request id', 80);
    const controller = new AbortController();
    running.set(requestId, controller);
    let finalUsage: Usage | null = null;
    let agentFolder = '';
    try {
      const { provider, modelId, system, messages, effort, strict, orchestrate } = request as ChatRequest;
      if (!Array.isArray(messages) || !messages.length || messages.length > 200) throw new Error('Invalid conversation');
      const clean: ChatRequest = {
        provider: assertProvider(provider),
        modelId: assertText(modelId, 'model id'),
        system: assertText(system, 'instructions', MAX_INSTRUCTIONS),
        messages: messages.map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: assertText(m.content, 'message', 200_000) })),
        effort: effort && EFFORTS.has(effort) ? effort : undefined,
        strict: strict === true,
        orchestrate: orchestrate ? orchestratePlan(orchestrate) : undefined,
      };
      const onDelta = (text: string) => {
        if (!event.sender.isDestroyed()) event.sender.send('chat:delta', requestId, text);
      };
      // A message sent right after launch waits for the local server instead of going to a cloud model.
      if (clean.provider === 'lmstudio') await localReady;
      const usage: Usage = { input: 0, output: 0 };
      const run = (request as ChatRequest).agent;
      const toolContext = async (run: AgentRun): Promise<ToolContext> => {
        const workspaceDir = assertText(run.workspaceDir, 'workspace path', 500);
        agentFolder = folderKey(workspaceDir);
        agentFolders.push(agentFolder);
        const messageId = Number(run.messageId);
        const permission = PERMISSIONS.has(run.permission) ? run.permission : 'ask';
        const servers = Array.isArray(run.mcpServers) ? run.mcpServers.slice(0, 20).map(mcpServer) : [];
        const { tools: mcpTools, errors } = await mcp.prepare(servers, workspaceDir);
        for (const e of errors) onDelta(`<tool>MCP server ${e.name} is unavailable: ${e.message.split('\n')[0].slice(0, 300)}</tool>\n\n`);
        return {
          workspaceDir,
          permission,
          mcpTools,
          signal: controller.signal,
          commandAllowed: (command) => matchesAllowed(config.allowedCommands(workspaceDir), command),
          beforeWrite: async (rel) => {
            if (!Number.isInteger(messageId)) return;
            checkpoints.track(workspaceDir, messageId, rel);
            await pictures.beforeChange(workspaceDir, messageId);
          },
          approve: (ask) =>
            new Promise<boolean>((resolve) => {
              if (controller.signal.aborted || event.sender.isDestroyed()) return resolve(false);
              const id = crypto.randomUUID();
              const settle = (ok: boolean) => {
                if (!approvals.delete(id)) return;
                controller.signal.removeEventListener('abort', onAbort);
                if (!event.sender.isDestroyed()) event.sender.send('agent:approval-closed', id);
                resolve(ok);
              };
              const onAbort = () => settle(false);
              approvals.set(id, { requestId, resolve: settle, workspaceDir, pattern: ask.pattern });
              controller.signal.addEventListener('abort', onAbort, { once: true });
              const payload: ApprovalRequest = { id, requestId, ...ask };
              event.sender.send('agent:approval', payload);
            }),
          ask: (questions) =>
            new Promise<string[][] | null>((resolve) => {
              if (controller.signal.aborted || event.sender.isDestroyed()) return resolve(null);
              const id = crypto.randomUUID();
              const settle = (answers: string[][] | null) => {
                if (!questionsPending.delete(id)) return;
                controller.signal.removeEventListener('abort', onAbort);
                if (!event.sender.isDestroyed()) event.sender.send('agent:question-closed', id);
                resolve(answers);
              };
              const onAbort = () => settle(null);
              questionsPending.set(id, settle);
              controller.signal.addEventListener('abort', onAbort, { once: true });
              const payload: QuestionRequest = { id, requestId, questions };
              event.sender.send('agent:question', payload);
            }),
        };
      };
      const ctx = run && typeof run === 'object' ? await toolContext(run) : null;
      if (clean.orchestrate) await orchestrator.orchestrate(clean, ctx, controller.signal, onDelta, usage);
      else if (ctx) await orchestrator.agentChat(clean, ctx, onDelta, usage);
      else await orchestrator.chat(clean, controller.signal, onDelta, usage);
      finalUsage = usage;
      broadcast('quota:changed', await quota.snapshot());
      return null;
    } catch (error) {
      return controller.signal.aborted ? null : error instanceof Error ? error.message : String(error);
    } finally {
      if (agentFolder) agentFolders.splice(agentFolders.indexOf(agentFolder), 1);
      // End marker on the delta channel: it cannot overtake the text sent before it, as the reply to this call can.
      // The marker also carries the tokens the provider reported, so the reply can show what it cost.
      if (!event.sender.isDestroyed()) event.sender.send('chat:delta', requestId, '', true, finalUsage);
      running.delete(requestId);
    }
  });
  handle('agent:respond', (id, approved, always) => {
    const pending = approvals.get(String(id));
    if (!pending) return;
    // Only the pattern the main process offered can be saved, never one sent from the page.
    if (approved === true && always === true && pending.pattern) config.allowCommand(pending.workspaceDir, pending.pattern);
    pending.resolve(approved === true);
  });
  handle('agent:answer', (id, answers) => {
    const clean = Array.isArray(answers)
      ? answers.slice(0, 4).map((a) => (Array.isArray(a) ? a.slice(0, 8).map((s) => String(s).slice(0, 500)) : []))
      : null;
    questionsPending.get(String(id))?.(clean);
  });
  handle('chat:abort', (id) => void running.get(String(id))?.abort());
  handle('auth:await-code', () => waitForOAuthCode());

  handle('quota:get', () => quota.snapshot());
  handle('quota:ring', (provider, modelId) => {
    const id = assertProvider(provider);
    const model = assertText(modelId, 'model id');
    const freeFromCatalog = id.startsWith('md:') && registry.of(id).some((m) => m.id === model && m.free);
    return freeFromCatalog ? { unlimited: true, remainingPct: 100, source: 'unmetered' } : quota.ring(id, model);
  });

  handle('skills:list', () => {
    const { dirs, pinned } = config.data.skills;
    return scanSkills(dirs).map((skill) => {
      const { body: _body, ...info } = skill;
      return { ...info, size: injectedSize(skill), pinned: pinned.includes(info.id) };
    });
  });
  // The renderer only says which scanned skills are on; the text always comes from the trusted folders.
  handle('skills:context', (message, modes) => {
    const wanted = modes && typeof modes === 'object' ? (modes as Record<string, unknown>) : {};
    const chosen = chosenSkills(scanSkills(config.data.skills.dirs), String(message).slice(0, 20_000), wanted);
    return { text: skillContext(chosen), names: chosen.map((s) => s.name) };
  });
  handle('skills:set-enabled', (enabled) => (config.updateSkills((s) => (s.enabled = enabled === true)), view()));
  handle('skills:pin', (skillId, pin) => {
    const id = assertText(skillId, 'skill id', 1000);
    config.updateSkills((s) => {
      s.pinned = s.pinned.filter((p) => p !== id);
      if (pin === true) s.pinned.push(id);
    });
    return view();
  });
  // Folders become trusted only through the native picker, never from a renderer-supplied path.
  handle('skills:add-folder', async () => {
    const picked = await dialog.showOpenDialog({ title: 'Trust a skills folder', properties: ['openDirectory'] });
    if (!picked.canceled) config.updateSkills((s) => (s.dirs = [...new Set([...s.dirs, ...picked.filePaths])]));
    return view();
  });
  handle('skills:remove-folder', (dir) => (config.updateSkills((s) => (s.dirs = s.dirs.filter((d) => d !== dir))), view()));

  handle('checkpoints:pick-workspace', async () => {
    const picked = await dialog.showOpenDialog({ title: 'Select Project Workspace', properties: ['openDirectory'] });
    return picked.canceled ? null : picked.filePaths[0] ?? null;
  });
  handle('checkpoints:open-sample', () => {
    const contents = ['cart.mjs', 'cart.test.mjs', 'index.html'].map((name) => ({
      name,
      bytes: readFileSync(new URL(`../../samples/broken-cart/${name}`, import.meta.url)),
    }));
    const samplesDir = path.join(dataDir, 'samples');
    mkdirSync(samplesDir, { recursive: true });
    const sample = mkdtempSync(path.join(samplesDir, 'Broken Cart '));
    for (const { name, bytes } of contents) writeFileSync(path.join(sample, name), bytes, { flag: 'wx' });
    config.setCheckCommand(sample, 'node --test cart.test.mjs');
    return sample;
  });
  handle('checkpoints:capture', (workspaceDir, messageId, files) =>
    checkpoints.capture(
      assertText(workspaceDir, 'workspace path', 500),
      Number(messageId),
      Array.isArray(files) ? files.map((f) => assertText(f, 'file path', 300)) : undefined,
    ),
  );
  handle('checkpoints:finalize', (workspaceDir, messageId) =>
    checkpoints.finalize(assertText(workspaceDir, 'workspace path', 500), Number(messageId)),
  );
  handle('checkpoints:diff', (workspaceDir, messageId) =>
    checkpoints.diff(assertText(workspaceDir, 'workspace path', 500), Number(messageId)),
  );
  handle('checkpoints:revert', (workspaceDir, messageId) =>
    checkpoints.revert(assertText(workspaceDir, 'workspace path', 500), Number(messageId)),
  );

  handle('checkpoints:pictures', (workspaceDir, messageId) => pictures.forReview(assertText(workspaceDir, 'workspace path', 500), Number(messageId)));
  handle('checkpoints:hunks', (workspaceDir, messageId) => checkpoints.hunks(assertText(workspaceDir, 'workspace path', 500), Number(messageId)));
  handle('checkpoints:apply-hunks', (workspaceDir, messageId, rejected) =>
    checkpoints.applyHunks(
      assertText(workspaceDir, 'workspace path', 500),
      Number(messageId),
      Array.isArray(rejected)
        ? rejected.map((r: { path: unknown; hunkIds: unknown }) => ({
            path: assertText(r.path, 'file path', 300),
            hunkIds: Array.isArray(r.hunkIds) ? r.hunkIds.map(Number).filter(Number.isInteger) : [],
          }))
        : [],
    ),
  );

  handle('symbols:index', (workspaceDir) => symbols.index(assertText(workspaceDir, 'workspace path', 500)));
  handle('symbols:read', (workspaceDir, file, start, end) =>
    symbols.read(assertText(workspaceDir, 'workspace path', 500), assertText(file, 'file path', 300), Number(start), Number(end)),
  );
  const activeChecks = new Set<string>();
  const check = async (dir: string, command: string | undefined, signal?: AbortSignal) => {
    const key = folderKey(dir);
    if (activeChecks.has(key)) throw new Error('A project check is already running for this folder.');
    activeChecks.add(key);
    try {
      return await runCheck(dir, command, undefined, signal);
    } finally {
      activeChecks.delete(key);
    }
  };
  handle('verify:run', (workspaceDir, command) => {
    const dir = assertText(workspaceDir, 'workspace path', 500);
    return check(dir, typeof command === 'string' && command.trim() ? command : resolveCheck(dir, config.checkCommand(dir))?.command);
  });
  handle('verify:command', (workspaceDir) => {
    const dir = assertText(workspaceDir, 'workspace path', 500);
    return resolveCheck(dir, config.checkCommand(dir));
  });
  handle('verify:set-command', (workspaceDir, command) => {
    const dir = assertText(workspaceDir, 'workspace path', 500);
    if (typeof command !== 'string') throw new Error('Invalid check command');
    config.setCheckCommand(dir, command.trim() ? assertCheckCommand(command) : '');
    return resolveCheck(dir, config.checkCommand(dir));
  });

  const preview = new PreviewServer((state) => broadcast('preview:changed', state));
  const pictures = new Pictures(checkpoints, () => preview.state);
  const shown = (url: string) => preview.state.state === 'running' && URL.canParse(url) && new URL(url).origin === new URL(preview.state.url!).origin;
  // The shown page runs in a frame that cannot call the app, so its errors are read from outside.
  app?.on?.('web-contents-created', (_event, contents) => {
    contents.on('did-frame-navigate', (_e, url, _code, _status, isMainFrame) => {
      if (!isMainFrame && shown(url)) broadcast('preview:problem', null);
    });
    contents.on('did-fail-load', (_e, code, description, url, isMainFrame) => {
      if (isMainFrame || code === -3 || !shown(url)) return; // -3: replaced by a newer load
      broadcast('preview:problem', { kind: 'blocked', text: description });
    });
    contents.on('console-message', (event) => {
      if (event.level === 'error' && event.frame && event.frame !== contents.mainFrame && shown(event.frame.url)) broadcast('preview:problem', { kind: 'error', text: event.message.slice(0, 600) });
    });
  });
  app?.on?.('will-quit', () => preview.stop());
  handle('preview:plan', (workspaceDir) => detectPreview(assertText(workspaceDir, 'workspace path', 500)));
  handle('preview:state', () => preview.state);
  handle('preview:start', async (workspaceDir) => {
    await preview.start(assertText(workspaceDir, 'workspace path', 500));
    return preview.state;
  });
  handle('preview:stop', () => preview.stop());
  handle('preview:open-in-browser', () => (preview.state.url ? shell.openExternal(preview.state.url) : undefined));

  handle('rules:read', (workspaceDir) => readProjectRules(assertText(workspaceDir, 'workspace path', 500)));
  handle('git:branches', (workspaceDir) => listBranches(assertText(workspaceDir, 'workspace path', 500)));
  handle('git:checkout', (workspaceDir, branch) => checkoutBranch(assertText(workspaceDir, 'workspace path', 500), assertText(branch, 'branch name', 200)));
  const tasks = new TaskRunner({
    dataDir,
    run: (request, ctx, onDelta) => orchestrator.agentChat(request, ctx, onDelta),
    onUpdate: (task) => broadcast('tasks:update', task),
    onRemoved: (id) => broadcast('tasks:update', { id, removed: true }),
    commandAllowed: (workspaceDir, command) => matchesAllowed(config.allowedCommands(workspaceDir), command),
    onRunEnd: () => void quota.snapshot().then((q) => broadcast('quota:changed', q), () => {}),
  });
  handle('tasks:list', () => tasks.list());
  handle('tasks:create', (input) => {
    const task = (input ?? {}) as NewTask;
    return tasks.create({
      workspaceDir: assertText(task.workspaceDir, 'workspace path', 500),
      prompt: assertText(task.prompt, 'task', 20_000),
      title: typeof task.title === 'string' && task.title.trim() ? assertText(task.title, 'title', 200) : undefined,
      provider: assertProvider(task.provider),
      modelId: assertText(task.modelId, 'model id'),
      system: task.system ? assertText(task.system, 'instructions', MAX_INSTRUCTIONS) : undefined,
      autoApprove: task.autoApprove === true,
    });
  });
  const automations = new Automations({
    dataDir,
    tasks,
    check,
    now: automationTimer?.now,
    busy: (dir) => activeChecks.has(folderKey(dir)) || agentFolders.includes(folderKey(dir)),
    onChange: (list) => broadcast('automations:changed', list),
  });
  automations.start(automationTimer?.everyMs);
  app?.on?.('will-quit', () => automations.dispose());
  handle('automations:list', () => automations.list());
  handle('automations:save', (input) => {
    const a = (input ?? {}) as AutomationInput;
    if (a.kind !== 'check' && a.kind !== 'task') throw new Error('Invalid automation');
    return automations.save({
      id: a.id === undefined ? undefined : assertText(a.id, 'automation id', 80),
      kind: a.kind,
      workspaceDir: assertText(a.workspaceDir, 'workspace path', 500),
      schedule: a.schedule,
      ...(a.kind === 'check'
        ? { command: typeof a.command === 'string' ? a.command : '' }
        : { prompt: assertText(a.prompt, 'task', 20_000), provider: assertProvider(a.provider), modelId: assertText(a.modelId, 'model id') }),
    });
  });
  handle('automations:set-on', (id, on) => automations.setOn(assertText(id, 'automation id', 80), on === true));
  handle('automations:remove', (id) => automations.remove(assertText(id, 'automation id', 80)));
  handle('automations:run', (id) => automations.runNow(assertText(id, 'automation id', 80)));
  handle('automations:stop', (id) => automations.stop(assertText(id, 'automation id', 80)));
  handle('tasks:stop', (id) => tasks.stop(assertText(id, 'task id', 80)));
  handle('tasks:follow-up', (id, text) => tasks.followUp(assertText(id, 'task id', 80), assertText(text, 'message', 20_000)));
  handle('tasks:respond', (id, approvalId, approved) => tasks.respond(assertText(id, 'task id', 80), String(approvalId), approved === true));
  handle('tasks:diff', (id) => tasks.diff(assertText(id, 'task id', 80)));
  handle('tasks:commit', (id) => tasks.commit(assertText(id, 'task id', 80)));
  handle('tasks:merge', (id) => tasks.merge(assertText(id, 'task id', 80)));
  handle('tasks:push', (id) => tasks.push(assertText(id, 'task id', 80)));
  handle('tasks:remove', (id) => tasks.remove(assertText(id, 'task id', 80)));
  handle('worktree:list',(workspaceDir) => listWorktrees(assertText(workspaceDir, 'workspace path', 500)));
  handle('worktree:create', (workspaceDir, name) => createWorktree(assertText(workspaceDir, 'workspace path', 500), assertText(name, 'worktree name', 60)));
  handle('worktree:merge', (workspaceDir, wt) => mergeWorktree(assertText(workspaceDir, 'workspace path', 500), assertText(wt, 'worktree path', 500)));
  handle('worktree:remove', (workspaceDir, wt) => removeWorktree(assertText(workspaceDir, 'workspace path', 500), assertText(wt, 'worktree path', 500)));

  handle('window:set-theme', (color, symbolColor) => {
    const hex = /^#[0-9a-fA-F]{6}$/;
    if (typeof color === 'string' && typeof symbolColor === 'string' && hex.test(color) && hex.test(symbolColor)) setTitlebarTheme?.(color, symbolColor);
  });

  handle('quick-ask:hide', () => quickAsk?.hide());
  handle('quick-ask:open-in-main', (payload) => {
    if (!payload || typeof payload !== 'object') return;
    const p = payload as QuickAskPayload;
    quickAsk?.openInMain({
      prompt: typeof p.prompt === 'string' ? p.prompt : '',
      reply: typeof p.reply === 'string' ? p.reply : '',
      modelName: typeof p.modelName === 'string' ? p.modelName : undefined,
    });
  });
  handle('quick-ask:set-shortcut', (accelerator) =>
    quickAsk ? quickAsk.setShortcut(typeof accelerator === 'string' ? accelerator : '') : { ok: true },
  );
  handle('clipboard:read-text', () => clipboard.readText());

  return {
    refresh,
    unloadLocal: () => {
      opencode.stop();
      return localHub.unload();
    },
  };
}
