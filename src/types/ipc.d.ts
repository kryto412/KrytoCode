// IPC contract shared by main, preload and renderer. Declarations only.

export type ProviderId =
  | 'openrouter'
  | 'google'
  | 'groq'
  | 'mistral'
  | 'nvidia'
  | 'deepseek'
  | 'xai'
  | 'ollama'
  | 'lmstudio'
  /** A GGUF file served by KrytoCode's own llama-server. */
  | 'llamacpp'
  | 'anthropic'
  | 'openai'
  | 'custom'
  | 'opencode'
  /** Free providers that need no key. */
  | 'kilo'
  | 'pollinations'
  | 'ovh'
  /** A provider added from the models.dev catalog. */
  | `md:${string}`;
export type Permission = 'read' | 'edit';
export type EffortLevel = 'auto' | 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'standard' | 'deep';

export interface ModelRef {
  provider: ProviderId;
  modelId: string;
}

export interface ModelInfo {
  provider: ProviderId;
  id: string;
  name: string;
  free: boolean;
  local: boolean;
  coding: boolean;
}

export interface ModelsView {
  models: Partial<Record<ProviderId, ModelInfo[]>>;
  syncedAt: Partial<Record<ProviderId, string>>;
  ollamaRunning: boolean;
  /** Where LM Studio answered on the last check. */
  lmstudioUrl?: string;
  /** Why a provider's last sync failed. */
  errors: Partial<Record<ProviderId, string>>;
  /** Learned from replies, keyed `provider:modelId`. Models never used are absent. */
  health?: Record<string, ModelHealthEntry>;
}

/** ok: last reply worked. flaky: failed lately, may be tried again. down: resting after failures until retryAt. */
export type ModelHealthStatus = 'ok' | 'flaky' | 'down';

export interface ModelHealthEntry {
  status: ModelHealthStatus;
  /** Failures in a row; 0 after a reply that worked. */
  fails: number;
  okAt?: number;
  failedAt?: number;
  retryAt?: number;
  lastError?: string;
}

export interface ChatRequest extends ModelRef {
  system: string;
  messages: { role: 'user' | 'assistant'; content: string }[];
  effort?: EffortLevel;
  /** Use only the chosen model: no silent switch to another free model on failure. */
  strict?: boolean;
  /** Set to let the model use tools in this workspace. */
  agent?: AgentRun;
  /** Set to run the Orchestrator: plan, advisor check, work, final check. */
  orchestrate?: OrchestratePlan;
}

/** Models for each Orchestrator role, best first. `workers` are fallbacks after the request's own model. */
export interface OrchestratePlan {
  planner: ModelRef[];
  advisor: ModelRef[];
  reader: ModelRef[];
  workers: ModelRef[];
}

export interface ModelCheckResult {
  provider: ProviderId;
  modelId: string;
  ok: boolean;
  ms: number;
  error?: string;
  /** Rate-limited or overloaded: it may work later, so it rests minutes, not hours. */
  busy?: boolean;
}

export interface ModelCheckProgress {
  done: number;
  total: number;
  result: ModelCheckResult;
}

/** 'edit' applies edits without asking (commands still ask); 'ask' asks for both; 'read' refuses both. */
export type AgentPermission = 'edit' | 'ask' | 'read';

export interface AgentRun {
  workspaceDir: string;
  /** The reply's message id; file changes are recorded in its checkpoint. */
  messageId: number;
  permission: AgentPermission;
  /** MCP servers from Settings > Plugins whose tools the agent may use. */
  mcpServers?: McpServerSpec[];
}

/** A saved MCP server: a command run over stdio, or an http(s) URL. */
export interface McpServerSpec {
  name: string;
  command: string;
}

export interface ApprovalRequest {
  id: string;
  /** The chat request this belongs to. */
  requestId: string;
  tool: 'edit' | 'command' | 'mcp';
  title: string;
  detail: string;
  /** For a command that is safe to remember: the rule "Always allow" saves for this project. */
  pattern?: string;
}

export interface AskQuestion {
  question: string;
  /** Short chip label for the tab. */
  header: string;
  multiSelect: boolean;
  options: { label: string; description?: string }[];
}

/** The agent asks the user to choose; answers[i] holds the picked labels (or typed text) for questions[i]. */
export interface QuestionRequest {
  id: string;
  requestId: string;
  questions: AskQuestion[];
}

export interface AgentConfig {
  name: string;
  /** Used as the agent's instructions. */
  about: string;
  builtin: boolean;
  /** Null means the router chooses. */
  provider: ProviderId | null;
  modelId: string | null;
  permission: Permission;
  /** While true, provider and model cannot change without unlocking first. */
  locked: boolean;
}

export interface Budget {
  monthlyTokens?: number;
  monthlyUsd?: number;
  /** User-entered prices, needed to turn tokens into USD. */
  usdPerMInput?: number;
  usdPerMOutput?: number;
}

export interface CustomProviderConfig {
  name: string;
  baseUrl: string;
  modelId?: string;
}

/** A provider offered by the models.dev catalog. */
export interface CatalogProvider {
  id: ProviderId;
  name: string;
  /** Where the API key will be sent. */
  host: string;
  docUrl?: string;
  total: number;
  /** Models the catalog prices at zero. */
  free: number;
}

export interface ConfigView {
  /** Connected catalog providers. */
  catalog: Partial<Record<ProviderId, { name: string }>>;
  agents: Record<string, AgentConfig>;
  baseUrls: Partial<Record<ProviderId, string>>;
  budgets: Partial<Record<ProviderId, Budget>>;
  skills: { enabled: boolean; dirs: string[]; pinned: string[] };
  routing: { localFirst: boolean };
  customProvider?: CustomProviderConfig | null;
  /** Commands that run without asking, by project folder. A command matches a pattern or the pattern plus more arguments. */
  allowedCommands: Record<string, string[]>;
  /** Check commands the user set, by project folder. Projects not listed use the detected one. */
  checkCommands: Record<string, string>;
  /** Key presence only; key material never leaves the main process. */
  keys: Partial<Record<ProviderId, { last4: string }>>;
}

export interface Usage {
  input: number;
  output: number;
  /** USD the provider itself reported (OpenRouter does); otherwise priced from src/lib/pricing.ts. */
  cost?: number;
  /** The model that actually answered, when the backend handed the request to another one (OpenCode failover). */
  modelId?: string;
}

export interface ProviderQuota {
  provider: ProviderId;
  session: Usage;
  month: Usage;
  budget: Budget | null;
  /** 0-100, or null when no cap or live header/subscription reading exists. */
  remainingPct: number | null;
  source: 'budget' | 'subscription' | 'headers' | 'unmetered';
  resetsAt: string | null;
}

export interface QuotaRing {
  unlimited: boolean;
  /** Null when a paid model has no cap to measure against. */
  remainingPct: number | null;
  source: ProviderQuota['source'];
}

export interface SkillInfo {
  id: string;
  name: string;
  description: string;
  path: string;
  /** Characters of this skill that reach the model when it is used. */
  size: number;
  pinned: boolean;
}

export interface RouteStep extends ModelRef {
  agentId: string;
  task: string;
  permission: Permission;
  matched: string[];
  /** Why this model was picked. */
  reason: string;
}

export interface RunOptions {
  /** 'default' if omitted, 'orchestrator', or any agent id. */
  agentId?: string;
  model?: ModelRef;
  /** 'read' lowers every step to read-only. */
  permission?: Permission;
}

export interface TraceStep extends RouteStep {
  skills: string[];
  status: 'planned' | 'done' | 'error';
  result: string;
  seconds: number;
  usage: Usage;
}

export interface Trace {
  steps: TraceStep[];
}

export type RamFit = 'Fits comfortably' | 'Tight fit' | 'Too large';

export interface HfGgufFile {
  filename: string;
  quant: string;
  sizeBytes: number;
  fit: RamFit;
  url: string;
}

export interface HfModelResult {
  id: string;
  downloads: number;
  likes: number;
  files: HfGgufFile[];
}

export interface LocalModelFile {
  filename: string;
  path: string;
  sizeBytes: number;
  fit: RamFit;
  loaded: boolean;
}

export interface LocalRuntimeStatus {
  totalRamBytes: number;
  modelsDir: string;
  loadedFilename: string | null;
  runtime: 'llama-server' | 'ollama' | 'lmstudio' | 'none';
  endpoint: string | null;
  models: LocalModelFile[];
}

export interface DownloadProgress {
  modelId: string;
  filename: string;
  downloadedBytes: number;
  totalBytes: number;
  speedBps: number;
  status: 'downloading' | 'done' | 'error' | 'cancelled';
  error?: string;
}

export interface LoadLocalResult {
  ok: boolean;
  needsRuntime?: boolean;
  downloadUrl?: string;
  endpoint?: string;
  error?: string;
}

export interface CheckpointDiffLine {
  type: 'ctx' | 'add' | 'del';
  text: string;
}

export interface CheckpointFileDiff {
  path: string;
  lines: CheckpointDiffLine[];
}

export interface CheckpointDiff {
  messageId: number;
  createdAt: string;
  files: CheckpointFileDiff[];
}

export interface RuleFile {
  /** Path relative to the project, with forward slashes. */
  name: string;
  chars: number;
  truncated: boolean;
}

export interface ProjectRules {
  files: RuleFile[];
  /** Text appended to the system prompt; empty when the project has no rules. */
  text: string;
}

export interface SymbolInfo {
  name: string;
  kind: 'function' | 'class' | 'component' | 'type';
  /** Workspace-relative path with forward slashes. */
  file: string;
  startLine: number;
  endLine: number;
  exported: boolean;
}

export interface SymbolBlock {
  text: string;
  startLine: number;
  endLine: number;
  /** True when the block was cut to the 60-line mention limit. */
  truncated: boolean;
}

export interface VerifyResult {
  ok: boolean;
  exitCode: number;
  /** Only the failing lines, at most 40. */
  errors: string[];
  /** The command that ran. */
  command?: string;
  /** No check command was set or found, so nothing ran. */
  skipped?: boolean;
}

export interface CheckCommand {
  command: string;
  /** custom: the user set it for this project; detected: read from the project's files. */
  source: 'custom' | 'detected';
  /** Where it came from, such as "package.json: typecheck, test". */
  reason: string;
}

export interface WorktreeInfo {
  path: string;
  branch: string | null;
  head: string;
  isMain: boolean;
}

export interface HunkLine {
  type: 'ctx' | 'add' | 'del';
  text: string;
}

export interface DiffHunk {
  id: number;
  oldStart: number;
  newStart: number;
  lines: HunkLine[];
}

export interface FileHunks {
  path: string;
  hunks: DiffHunk[];
}

/** How a project's site can be shown: its pages as they are, or by running its own command. */
export type PreviewPlan =
  | { kind: 'static'; root: string; page: string }
  | { kind: 'command'; command: string; installs: boolean; reloadsItself: boolean };

/** Two pictures as data URLs, or `same` when the change does not show on the page as it opens. */
export type ChangePictures = { same: true } | { same?: undefined; before: string; after: string };

export interface PreviewState {
  state: 'off' | 'starting' | 'running' | 'failed';
  /** Goes up with every change; a new number while running means the page should load again. */
  version: number;
  dir?: string;
  url?: string;
  command?: string;
  /** The last line the command printed while starting. */
  line?: string;
  errors?: string[];
}

/** Something that went wrong inside the shown page; null once it loads again. */
export type PreviewProblem = { kind: 'error' | 'blocked'; text: string } | null;

export interface QuickAskPayload {
  prompt: string;
  reply: string;
  modelName?: string;
}

export interface KrytoCodeApi {
  /** The first language in the Windows settings, such as "uz-Latn-UZ". */
  systemLanguage: string;
  config: {
    get(): Promise<ConfigView>;
    setAgent(agentId: string, patch: Partial<AgentConfig>): Promise<ConfigView>;
    setBaseUrl(provider: ProviderId, url: string): Promise<ConfigView>;
    setBudget(provider: ProviderId, budget: Budget | null): Promise<ConfigView>;
    setLocalFirst(enabled: boolean): Promise<ConfigView>;
    /** Stops a command pattern from running without asking in that project. */
    removeAllowedCommand(workspaceDir: string, pattern: string): Promise<ConfigView>;
    /** A blank key keeps the saved one while the address is unchanged. */
    setCustomProvider(custom: CustomProviderConfig & { key?: string; removeKey?: boolean }): Promise<{ config: ConfigView; models: ModelsView; verified: boolean }>;
  };
  local: {
    status(): Promise<LocalRuntimeStatus>;
    searchHf(query: string): Promise<HfModelResult[]>;
    download(modelId: string, filename: string, url: string): Promise<void>;
    cancelDownload(filename: string): Promise<void>;
    load(filename: string): Promise<LoadLocalResult>;
    unload(): Promise<LocalRuntimeStatus>;
    onProgress(listener: (progress: DownloadProgress) => void): () => void;
  };
  agents: {
    create(agent: { id: string; name: string; about: string; permission?: Permission }): Promise<ConfigView>;
    remove(agentId: string): Promise<ConfigView>;
  };
  models: {
    list(): Promise<ModelsView>;
    refresh(): Promise<ModelsView>;
    syncFree(): Promise<ModelInfo[]>;
    detectOllama(): Promise<{ running: boolean; models: ModelInfo[] }>;
    onChange(listener: (models: ModelsView) => void): () => void;
    /** Sends one tiny prompt to each model; failures rest for hours and drop out of the picker. */
    check(items: ModelRef[]): Promise<ModelCheckResult[]>;
    cancelCheck(): Promise<void>;
    onCheckProgress(listener: (progress: ModelCheckProgress) => void): () => void;
  };
  keys: {
    set(provider: ProviderId, key: string): Promise<ConfigView>;
    delete(provider: ProviderId): Promise<ConfigView>;
  };
  providers: {
    catalog(): Promise<CatalogProvider[]>;
    /** Checks the key, pins the provider's address and adds its models. */
    /** `verified` is false when the provider offered no free way to test the key. */
    connect(id: ProviderId, key: string): Promise<{ config: ConfigView; models: ModelsView; verified: boolean }>;
    /** Opens a terminal running OpenCode's own sign-in. */
    opencodeLogin(account: 'github-copilot' | 'openai'): Promise<{ ok: boolean; error?: string }>;
    /** Restarts the OpenCode backend so new sign-ins show up. */
    opencodeRefresh(): Promise<ModelsView>;
  };
  orchestrator: {
    plan(prompt: string, options?: RunOptions): Promise<Trace>;
    run(prompt: string, options?: RunOptions): Promise<Trace>;
  };
  /** Saved conversations, one file each in the app's data folder. Messages are kept as plain JSON. */
  chats: {
    load(): Promise<{ chats: Record<string, unknown[]>; migrated: boolean }>;
    /** One-time copy of the old localStorage history; does nothing once it has run. */
    import(all: Record<string, unknown[]>): Promise<{ imported: number; skipped: number }>;
    search(query: string): Promise<ChatSearchHit[]>;
    /** Fire-and-forget, so it still lands while the window is closing. */
    save(threadId: string, messages: unknown[]): void;
    remove(threadId: string): void;
  };
  chat: {
    /** Resolves with the tokens the provider reported once the reply is complete; rejects with a readable reason. */
    send(id: string, request: ChatRequest): Promise<Usage | null>;
    abort(id: string): Promise<void>;
    onDelta(listener: (id: string, text: string) => void): () => void;
  };
  auth: {
    /** Resolves with the OAuth code sent to the loopback redirect. */
    awaitCode(): Promise<string>;
  };
  quota: {
    get(): Promise<ProviderQuota[]>;
    ring(provider: ProviderId, modelId: string): Promise<QuotaRing>;
    onChange(listener: (quotas: ProviderQuota[]) => void): () => void;
  };
  skills: {
    list(): Promise<SkillInfo[]>;
    /** The text to add to one message for the folder skills the user switched on. */
    context(message: string, modes: Record<string, 'off' | 'auto' | 'always'>): Promise<{ text: string; names: string[] }>;
    setEnabled(enabled: boolean): Promise<ConfigView>;
    pin(skillId: string, pinned: boolean): Promise<ConfigView>;
    /** Opens a native folder picker; the chosen folder becomes trusted. */
    addFolder(): Promise<ConfigView>;
    removeFolder(dir: string): Promise<ConfigView>;
  };
  checkpoints: {
    pickWorkspace(): Promise<string | null>;
    openSample(): Promise<string>;
    capture(workspaceDir: string, messageId: number, files?: string[]): Promise<{ filesCount: number }>;
    finalize(workspaceDir: string, messageId: number): Promise<{ filesCount: number }>;
    diff(workspaceDir: string, messageId: number): Promise<CheckpointDiff>;
    revert(workspaceDir: string, messageId: number): Promise<{ ok: boolean; restoredCount: number }>;
    /** The site before and after this change; null when the project has no page that can be photographed. */
    pictures(workspaceDir: string, messageId: number): Promise<ChangePictures | null>;
    /** The checkpoint's changes grouped into hunks. */
    hunks(workspaceDir: string, messageId: number): Promise<FileHunks[]>;
    /** Reverts the rejected hunks on disk; accepted hunks stay as written. */
    applyHunks(workspaceDir: string, messageId: number, rejected: { path: string; hunkIds: number[] }[]): Promise<{ revertedCount: number }>;
  };
  symbols: {
    /** Cached per project; only files changed since the last call are re-scanned. */
    index(workspaceDir: string): Promise<SymbolInfo[]>;
    read(workspaceDir: string, file: string, startLine: number, endLine: number): Promise<SymbolBlock>;
  };
  verify: {
    /** Runs the given command, else the project's own one (custom, then detected). Skipped when there is none. */
    run(workspaceDir: string, command?: string): Promise<VerifyResult>;
    /** The command a run would use, or null when nothing was set or found. */
    command(workspaceDir: string): Promise<CheckCommand | null>;
    /** Sets this project's check command; an empty string goes back to detection. */
    setCommand(workspaceDir: string, command: string): Promise<CheckCommand | null>;
  };
  preview: {
    /** What a start would do, or null when the project has no page. Runs nothing. */
    plan(workspaceDir: string): Promise<PreviewPlan | null>;
    state(): Promise<PreviewState>;
    start(workspaceDir: string): Promise<PreviewState>;
    stop(): Promise<void>;
    openInBrowser(): Promise<void>;
    onChange(listener: (state: PreviewState) => void): () => void;
    onProblem(listener: (problem: PreviewProblem) => void): () => void;
  };
  rules: {
    /** AGENTS.md, CLAUDE.md, .cursorrules and always-on .cursor/rules of the open project. */
    read(workspaceDir: string): Promise<ProjectRules>;
  };
  git: {
    branches(workspaceDir: string): Promise<{ current: string | null; branches: string[] }>;
    checkout(workspaceDir: string, branch: string): Promise<void>;
  };
  worktrees: {
    list(workspaceDir: string): Promise<WorktreeInfo[]>;
    create(workspaceDir: string, name: string): Promise<WorktreeInfo>;
    merge(workspaceDir: string, worktreePath: string): Promise<{ merged: boolean; message: string }>;
    remove(workspaceDir: string, worktreePath: string): Promise<void>;
  };
  /** Background agents, each in its own worktree; several run at once. */
  automations: {
    list(): Promise<AutomationView[]>;
    save(input: AutomationInput): Promise<AutomationView>;
    setOn(id: string, on: boolean): Promise<void>;
    remove(id: string): Promise<void>;
    /** Resolves when a check has ended, or an AI task has been handed over. */
    runNow(id: string): Promise<void>;
    stop(id: string): Promise<void>;
    onChange(listener: (list: AutomationView[]) => void): () => void;
  };
  tasks: {
    list(): Promise<TaskView[]>;
    create(task: NewTask): Promise<TaskView>;
    stop(id: string): Promise<void>;
    /** Runs the agent again in the same worktree with more instructions. */
    followUp(id: string, text: string): Promise<void>;
    respond(id: string, approvalId: string, approved: boolean): Promise<void>;
    diff(id: string): Promise<TaskDiff>;
    commit(id: string): Promise<{ committed: boolean; message: string }>;
    /** Commits, then merges the task's branch into the project's checked-out branch. */
    merge(id: string): Promise<{ merged: boolean; message: string }>;
    /** Commits and pushes the branch; returns the page that opens a pull request when the remote is GitHub. */
    push(id: string): Promise<{ url: string | null; message: string }>;
    /** Stops the task, removes its worktree and branch, and forgets it. */
    remove(id: string): Promise<void>;
    /** Fires with the latest state of one task; `removed` once it is gone. */
    onUpdate(listener: (task: TaskView | { id: string; removed: true }) => void): () => void;
  };
  mcp: {
    /** Starts the server if needed and lists its tools; rejects with the reason it could not connect. */
    check(server: McpServerSpec, workspaceDir?: string): Promise<{ tools: { name: string; description: string }[] }>;
  };
  agent: {
    onApproval(listener: (request: ApprovalRequest) => void): () => void;
    /** Fires when a pending approval is no longer needed (answered elsewhere or the run stopped). */
    onApprovalClosed(listener: (id: string) => void): () => void;
    /** `always` also saves the request's command pattern for its project. */
    respond(id: string, approved: boolean, always?: boolean): Promise<void>;
    onQuestion(listener: (request: QuestionRequest) => void): () => void;
    onQuestionClosed(listener: (id: string) => void): () => void;
    /** Null means the user skipped. */
    answer(id: string, answers: string[][] | null): Promise<void>;
  };
  window: {
    setTheme(color: string, symbolColor: string): Promise<void>;
  };
  quickAsk: {
    hide(): Promise<void>;
    openInMain(payload: QuickAskPayload): Promise<void>;
    setShortcut(accelerator: string): Promise<{ ok: boolean; error?: string }>;
    onContinue(listener: (payload: QuickAskPayload) => void): () => void;
  };
  clipboard: {
    readText(): Promise<string>;
  };
  /** A newer version from GitHub Releases, downloaded in the background (installed build only). */
  updates: {
    onReady(listener: (version: string) => void): () => void;
    install(): Promise<void>;
  };
}

export interface ChatSearchHit {
  threadId: string;
  messageId: number;
  snippet: string;
}

declare global {
  interface Window {
    krytocode?: KrytoCodeApi;
  }
}

/** queued → running ⇄ waiting (a command needs approval) → review | failed | stopped → merged | pushed. */
export type TaskStatus = 'queued' | 'running' | 'waiting' | 'review' | 'failed' | 'stopped' | 'merged' | 'pushed';

/** A background agent run in its own git worktree. */
export interface TaskView {
  id: string;
  title: string;
  prompt: string;
  status: TaskStatus;
  provider: ProviderId;
  modelId: string;
  /** The project the task was started from (the main checkout). */
  workspaceDir: string;
  worktreePath: string;
  branch: string;
  /** Branch of the main checkout when the task started; merges and PRs target it. */
  baseBranch: string | null;
  /** Commands run without asking. */
  autoApprove: boolean;
  /** The agent's streamed output, tail-capped. */
  log: string;
  error?: string;
  /** Set while status is 'waiting'. */
  approval?: { id: string; tool: 'edit' | 'command'; title: string; detail: string };
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
  /** Web page for opening a pull request, after a push to a GitHub remote. */
  prUrl?: string;
}

export interface NewTask {
  workspaceDir: string;
  prompt: string;
  title?: string;
  provider: ProviderId;
  modelId: string;
  /** Extra instructions, such as the chosen agent's description. */
  system?: string;
  autoApprove?: boolean;
}

/** Times are HH:MM in the PC's own time zone; days count from Sunday = 0. */
export type AutomationSchedule =
  | { every: 'hours'; hours: number }
  | { every: 'day' | 'weekdays'; time: string }
  | { every: 'week'; day: number; time: string };

export interface AutomationInput {
  /** Set to change an existing automation. */
  id?: string;
  /** check: a command in the real folder; task: the AI works on a separate copy. */
  kind: 'check' | 'task';
  workspaceDir: string;
  schedule: AutomationSchedule;
  /** For a check: exactly this runs, even if the project's own check changes later. */
  command?: string;
  /** For a task: what to do, and the model that does it every time. */
  prompt?: string;
  provider?: ProviderId;
  modelId?: string;
}

export interface AutomationView extends Omit<AutomationInput, 'id'> {
  id: string;
  on: boolean;
  createdAt: number;
  nextRun: number;
  running: boolean;
  last?: {
    at: number;
    /** started: an AI task was handed to the task board as `taskId`. */
    status: 'passed' | 'failed' | 'started';
    errors: string[];
    /** The user should hear about this result. */
    tell: boolean;
    taskId?: string;
  };
  /** The latest planned run did not happen, and why. */
  skipped?: { at: number; reason: string };
}

export interface TaskDiff {
  /** `git diff --stat` against the commit the task started from. */
  stat: string;
  patch: string;
  files: number;
}
