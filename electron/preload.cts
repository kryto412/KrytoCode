// Sandboxed preload: exposes a fixed API, never ipcRenderer itself.
import type { KrytoCodeApi, ApprovalRequest, AutomationView, DownloadProgress, ModelCheckProgress, ModelsView, PreviewProblem, PreviewState, ProviderQuota, QuestionRequest, QuickAskPayload, Usage } from '../src/types/ipc.js' with { 'resolution-mode': 'import' };
import electron = require('electron');

const { contextBridge, ipcRenderer } = electron;
const call = (channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args);

const LANGUAGE = '--kc-language=';

const api: KrytoCodeApi = {
  systemLanguage: process.argv.find((arg) => arg.startsWith(LANGUAGE))?.slice(LANGUAGE.length) ?? '',
  config: {
    get: () => call('config:get'),
    setAgent: (agentId, patch) => call('config:set-agent', agentId, patch),
    setBaseUrl: (provider, url) => call('config:set-base-url', provider, url),
    setBudget: (provider, budget) => call('config:set-budget', provider, budget),
    setLocalFirst: (enabled) => call('config:set-local-first', enabled),
    removeAllowedCommand: (workspaceDir, pattern) => call('config:remove-allowed-command', workspaceDir, pattern),
    setCustomProvider: (custom) => call('config:set-custom-provider', custom),
  },
  local: {
    status: () => call('local:status'),
    searchHf: (query) => call('local:hf-search', query),
    download: (modelId, filename, url) => call('local:download', modelId, filename, url),
    cancelDownload: (filename) => call('local:cancel-download', filename),
    load: (filename) => call('local:load', filename),
    unload: () => call('local:unload'),
    onProgress: (listener) => {
      const forward = (_event: unknown, progress: DownloadProgress) => listener(progress);
      ipcRenderer.on('local:download-progress', forward);
      return () => void ipcRenderer.removeListener('local:download-progress', forward);
    },
  },
  agents: {
    create: (agent) => call('agents:create', agent),
    remove: (agentId) => call('agents:remove', agentId),
  },
  models: {
    list: () => call('models:list'),
    refresh: () => call('models:refresh'),
    syncFree: () => call('openrouter:syncFree'),
    detectOllama: () => call('local:detectOllama'),
    onChange: (listener) => {
      const forward = (_event: unknown, models: ModelsView) => listener(models);
      ipcRenderer.on('models:changed', forward);
      return () => void ipcRenderer.removeListener('models:changed', forward);
    },
    check: (items) => call('models:check', items),
    cancelCheck: () => call('models:check-cancel'),
    onCheckProgress: (listener) => {
      const forward = (_event: unknown, progress: ModelCheckProgress) => listener(progress);
      ipcRenderer.on('models:check-progress', forward);
      return () => void ipcRenderer.removeListener('models:check-progress', forward);
    },
  },
  keys: {
    set: (provider, key) => call('keys:set', provider, key),
    delete: (provider) => call('keys:delete', provider),
  },
  providers: {
    catalog: () => call('providers:catalog'),
    connect: (id, key) => call('providers:connect', id, key),
    opencodeLogin: (account) => call('providers:opencode-login', account),
    opencodeRefresh: () => call('providers:opencode-refresh'),
  },
  orchestrator: {
    plan: (prompt, options) => call('orchestrator:plan', prompt, options),
    run: (prompt, options) => call('orchestrator:run', prompt, options),
  },
  chats: {
    load: () => call('chats:load'),
    import: (all) => call('chats:import', all),
    search: (query) => call('chats:search', query),
    save: (threadId, messages) => ipcRenderer.send('chats:save', threadId, messages),
    remove: (threadId) => ipcRenderer.send('chats:remove', threadId),
  },
  chat: {
    send: async (id, request) => {
      let arrived = () => {};
      let usage: Usage | null = null;
      const ended = new Promise<void>((resolve) => (arrived = resolve));
      const watch = (_event: unknown, from: string, _text: string, end?: boolean, reported?: Usage | null) => {
        if (!end || from !== id) return;
        usage = reported ?? null;
        arrived();
      };
      ipcRenderer.on('chat:delta', watch);
      try {
        const error = await call('chat:send', id, request);
        // The reply can arrive before the last text. Wait for the end marker, so callers can stop listening.
        // The time limit only keeps a lost marker from leaving the chat busy forever.
        await Promise.race([ended, new Promise((resolve) => setTimeout(resolve, 1000))]);
        if (error) throw new Error(error);
        return usage;
      } finally {
        ipcRenderer.removeListener('chat:delta', watch);
      }
    },
    abort: (id) => call('chat:abort', id),
    onDelta: (listener) => {
      const forward = (_event: unknown, id: string, text: string, end?: boolean) => {
        if (!end) listener(id, text);
      };
      ipcRenderer.on('chat:delta', forward);
      return () => void ipcRenderer.removeListener('chat:delta', forward);
    },
  },
  auth: {
    awaitCode: () => call('auth:await-code'),
  },
  quota: {
    get: () => call('quota:get'),
    ring: (provider, modelId) => call('quota:ring', provider, modelId),
    onChange: (listener) => {
      const forward = (_event: unknown, quotas: ProviderQuota[]) => listener(quotas);
      ipcRenderer.on('quota:changed', forward);
      return () => void ipcRenderer.removeListener('quota:changed', forward);
    },
  },
  skills: {
    list: () => call('skills:list'),
    context: (message, modes) => call('skills:context', message, modes),
    setEnabled: (enabled) => call('skills:set-enabled', enabled),
    pin: (skillId, pinned) => call('skills:pin', skillId, pinned),
    addFolder: () => call('skills:add-folder'),
    removeFolder: (dir) => call('skills:remove-folder', dir),
  },
  checkpoints: {
    pickWorkspace: () => call('checkpoints:pick-workspace'),
    openSample: () => call('checkpoints:open-sample'),
    capture: (workspaceDir, messageId, files) => call('checkpoints:capture', workspaceDir, messageId, files),
    finalize: (workspaceDir, messageId) => call('checkpoints:finalize', workspaceDir, messageId),
    diff: (workspaceDir, messageId) => call('checkpoints:diff', workspaceDir, messageId),
    revert: (workspaceDir, messageId) => call('checkpoints:revert', workspaceDir, messageId),
    pictures: (workspaceDir, messageId) => call('checkpoints:pictures', workspaceDir, messageId),
    hunks: (workspaceDir, messageId) => call('checkpoints:hunks', workspaceDir, messageId),
    applyHunks: (workspaceDir, messageId, rejected) => call('checkpoints:apply-hunks', workspaceDir, messageId, rejected),
  },
  symbols: {
    index: (workspaceDir) => call('symbols:index', workspaceDir),
    read: (workspaceDir, file, startLine, endLine) => call('symbols:read', workspaceDir, file, startLine, endLine),
  },
  verify: {
    run: (workspaceDir, command) => call('verify:run', workspaceDir, command),
    command: (workspaceDir) => call('verify:command', workspaceDir),
    setCommand: (workspaceDir, command) => call('verify:set-command', workspaceDir, command),
  },
  preview: {
    plan: (workspaceDir) => call('preview:plan', workspaceDir),
    state: () => call('preview:state'),
    start: (workspaceDir) => call('preview:start', workspaceDir),
    stop: () => call('preview:stop'),
    openInBrowser: () => call('preview:open-in-browser'),
    onChange: (listener) => {
      const forward = (_event: unknown, state: PreviewState) => listener(state);
      ipcRenderer.on('preview:changed', forward);
      return () => void ipcRenderer.removeListener('preview:changed', forward);
    },
    onProblem: (listener) => {
      const forward = (_event: unknown, problem: PreviewProblem) => listener(problem);
      ipcRenderer.on('preview:problem', forward);
      return () => void ipcRenderer.removeListener('preview:problem', forward);
    },
  },
  rules: {
    read: (workspaceDir) => call('rules:read', workspaceDir),
  },
  git: {
    branches: (workspaceDir) => call('git:branches', workspaceDir),
    checkout: (workspaceDir, branch) => call('git:checkout', workspaceDir, branch),
  },
  worktrees: {
    list: (workspaceDir) => call('worktree:list', workspaceDir),
    create: (workspaceDir, name) => call('worktree:create', workspaceDir, name),
    merge: (workspaceDir, worktreePath) => call('worktree:merge', workspaceDir, worktreePath),
    remove: (workspaceDir, worktreePath) => call('worktree:remove', workspaceDir, worktreePath),
  },
  automations: {
    list: () => call('automations:list'),
    save: (input) => call('automations:save', input),
    setOn: (id, on) => call('automations:set-on', id, on),
    remove: (id) => call('automations:remove', id),
    runNow: (id) => call('automations:run', id),
    stop: (id) => call('automations:stop', id),
    onChange: (listener) => {
      const forward = (_event: unknown, list: AutomationView[]) => listener(list);
      ipcRenderer.on('automations:changed', forward);
      return () => void ipcRenderer.removeListener('automations:changed', forward);
    },
  },
  tasks: {
    list: () => call('tasks:list'),
    create: (task) => call('tasks:create', task),
    stop: (id) => call('tasks:stop', id),
    followUp: (id, text) => call('tasks:follow-up', id, text),
    respond: (id, approvalId, approved) => call('tasks:respond', id, approvalId, approved),
    diff: (id) => call('tasks:diff', id),
    commit: (id) => call('tasks:commit', id),
    merge: (id) => call('tasks:merge', id),
    push: (id) => call('tasks:push', id),
    remove: (id) => call('tasks:remove', id),
    onUpdate: (listener) => {
      const forward = (_event: unknown, task: Parameters<typeof listener>[0]) => listener(task);
      ipcRenderer.on('tasks:update', forward);
      return () => void ipcRenderer.removeListener('tasks:update', forward);
    },
  },
  mcp: {
    check: (server, workspaceDir) => call('mcp:check', server, workspaceDir),
  },
  agent: {
    onApproval: (listener) => {
      const forward = (_event: unknown, request: ApprovalRequest) => listener(request);
      ipcRenderer.on('agent:approval', forward);
      return () => void ipcRenderer.removeListener('agent:approval', forward);
    },
    onApprovalClosed: (listener) => {
      const forward = (_event: unknown, id: string) => listener(id);
      ipcRenderer.on('agent:approval-closed', forward);
      return () => void ipcRenderer.removeListener('agent:approval-closed', forward);
    },
    respond: (id, approved, always) => call('agent:respond', id, approved, always === true),
    onQuestion: (listener) => {
      const forward = (_event: unknown, request: QuestionRequest) => listener(request);
      ipcRenderer.on('agent:question', forward);
      return () => void ipcRenderer.removeListener('agent:question', forward);
    },
    onQuestionClosed: (listener) => {
      const forward = (_event: unknown, id: string) => listener(id);
      ipcRenderer.on('agent:question-closed', forward);
      return () => void ipcRenderer.removeListener('agent:question-closed', forward);
    },
    answer: (id, answers) => call('agent:answer', id, answers),
  },
  window: {
    setTheme: (color, symbolColor) => call('window:set-theme', color, symbolColor),
  },
  quickAsk: {
    hide: () => call('quick-ask:hide'),
    openInMain: (payload) => call('quick-ask:open-in-main', payload),
    setShortcut: (accelerator) => call('quick-ask:set-shortcut', accelerator),
    onContinue: (listener) => {
      const forward = (_event: unknown, payload: QuickAskPayload) => listener(payload);
      ipcRenderer.on('quick-ask:continue', forward);
      return () => void ipcRenderer.removeListener('quick-ask:continue', forward);
    },
  },
  clipboard: {
    readText: () => call('clipboard:read-text'),
  },
  updates: {
    onReady: (listener) => {
      const forward = (_event: unknown, version: string) => listener(version);
      ipcRenderer.on('app:update-ready', forward);
      return () => void ipcRenderer.removeListener('app:update-ready', forward);
    },
    install: () => call('app:install-update'),
  },
};

contextBridge.exposeInMainWorld('krytocode', api);
