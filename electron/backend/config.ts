import path from 'node:path';
import type { AgentConfig, Budget, ConfigView, CustomProviderConfig, ProviderId } from '../../src/types/ipc.js';
import { JsonStore } from './store.js';

export const PROVIDER_IDS: readonly ProviderId[] = ['openrouter', 'google', 'groq', 'mistral', 'nvidia', 'deepseek', 'xai', 'ollama', 'lmstudio', 'llamacpp', 'anthropic', 'openai', 'custom', 'opencode', 'kilo', 'pollinations', 'ovh'];

const agent = (name: string, about: string, permission: AgentConfig['permission']): AgentConfig => ({
  name, about, permission, provider: null, modelId: null, locked: false, builtin: true,
});

// No preset models: the router only uses what the user has connected.
const DEFAULT_AGENTS: Record<string, AgentConfig> = {
  default: agent('Default', 'General help.', 'edit'),
  orchestrator: agent('Orchestrator', 'Route work to the other agents.', 'read'),
  build: agent('Build', 'Write and edit code.', 'edit'),
  plan: agent('Plan', 'Break goals into ordered steps.', 'read'),
  architect: agent('Architect', 'Design system shape and review structure.', 'read'),
  debugger: agent('Debugger', 'Reproduce and fix bugs.', 'edit'),
  teacher: agent('Teacher', 'Explain what changed and why.', 'read'),
};

type Stored = Omit<ConfigView, 'keys'>;

export function assertProvider(value: unknown): ProviderId {
  if (!PROVIDER_IDS.includes(value as ProviderId) && !(typeof value === 'string' && /^md:[a-z0-9][a-z0-9._-]{0,59}$/.test(value))) throw new Error('Unknown provider');
  return value as ProviderId;
}

export function assertText(value: unknown, label: string, max = 200): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(`Invalid ${label}`);
  return value.trim();
}

function assertPermission(value: unknown): AgentConfig['permission'] {
  if (value !== 'read' && value !== 'edit') throw new Error('Invalid permission');
  return value;
}

const isLoopback = (host: string) => ['localhost', '127.0.0.1', '[::1]'].includes(host);

function cleanBaseUrl(text: string): string {
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    throw new Error('Enter a full address, such as https://api.example.com/v1');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('Base URL must use http or https');
  if (parsed.protocol === 'http:' && !isLoopback(parsed.hostname)) throw new Error('HTTP is only allowed for localhost');
  return parsed.toString().replace(/\/$/, '');
}

export class Config {
  private readonly store: JsonStore<Stored>;

  constructor(dir: string, skillDirs: string[]) {
    this.store = new JsonStore<Stored>(path.join(dir, 'config.json'), {
      agents: {},
      baseUrls: {},
      budgets: {},
      skills: { enabled: false, dirs: skillDirs, pinned: [] },
      routing: { localFirst: false },
      catalog: {},
      allowedCommands: {},
      checkCommands: {},
    });
    this.store.data.catalog ??= {};
    this.store.data.allowedCommands ??= {};
    this.store.data.checkCommands ??= {};
    const saved = this.store.data.agents;
    this.store.data.agents = Object.fromEntries(
      [...new Set([...Object.keys(DEFAULT_AGENTS), ...Object.keys(saved)])].map((id) => {
        const builtin = Object.hasOwn(DEFAULT_AGENTS, id);
        return [id, { ...(builtin ? DEFAULT_AGENTS[id] : agent(id, 'Custom agent.', 'read')), ...saved[id], builtin }];
      }),
    );
  }

  get data(): Readonly<Stored> {
    return this.store.data;
  }

  agent(agentId: string): AgentConfig {
    if (!Object.hasOwn(this.store.data.agents, agentId)) throw new Error(`Unknown agent: ${agentId}`);
    return this.store.data.agents[agentId];
  }

  createAgent(input: unknown): void {
    if (typeof input !== 'object' || !input) throw new Error('Invalid agent');
    const { id, name, about, permission } = input as Record<string, unknown>;
    if (typeof id !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(id)) throw new Error('Invalid agent id');
    if (Object.hasOwn(this.store.data.agents, id)) throw new Error(`Agent "${id}" already exists`);
    this.store.data.agents[id] = {
      ...agent(assertText(name, 'agent name', 60), assertText(about, 'agent instructions', 4000), assertPermission(permission ?? 'read')),
      builtin: false,
    };
    this.store.save();
  }

  removeAgent(agentId: unknown): void {
    const id = assertText(agentId, 'agent id', 40);
    if (this.agent(id).builtin) throw new Error('Built-in agents cannot be removed');
    delete this.store.data.agents[id];
    this.store.save();
  }

  setAgent(agentId: unknown, patch: unknown): void {
    const id = assertText(agentId, 'agent id', 40);
    const current = this.agent(id);
    if (typeof patch !== 'object' || !patch) throw new Error('Invalid agent patch');
    const p = patch as Partial<AgentConfig>;
    const next: AgentConfig = { ...current };
    if (p.name !== undefined && !current.builtin) next.name = assertText(p.name, 'agent name', 60);
    if (p.about !== undefined) next.about = assertText(p.about, 'agent instructions', 4000);
    if (p.provider !== undefined) next.provider = p.provider === null ? null : assertProvider(p.provider);
    if (p.modelId !== undefined) next.modelId = p.modelId === null ? null : assertText(p.modelId, 'model id');
    if (p.permission !== undefined) next.permission = assertPermission(p.permission);
    if (p.locked !== undefined) next.locked = p.locked === true;
    const modelChanged = next.provider !== current.provider || next.modelId !== current.modelId;
    // Unlocking must be its own step, so one call cannot both unlock and swap the model.
    if (current.locked && modelChanged) throw new Error(`Agent "${id}" is locked to ${current.modelId}`);
    if (next.locked && !(next.provider && next.modelId)) throw new Error('Choose a model before locking');
    this.store.data.agents[id] = next;
    this.store.save();
  }

  /** Gate that any future file-writing path must call first. */
  assertCanEdit(agentId: string): void {
    if (this.agent(agentId).permission !== 'edit') throw new Error(`Agent "${agentId}" is read-only`);
  }

  setLocalFirst(enabled: unknown): void {
    this.store.data.routing.localFirst = enabled === true;
    this.store.save();
  }

  setBaseUrl(provider: ProviderId, url: unknown): void {
    if (provider !== 'ollama' && provider !== 'custom') throw new Error(`${provider} has a fixed endpoint`);
    const text = typeof url === 'string' ? url.trim() : '';
    if (!text) {
      delete this.store.data.baseUrls[provider];
      this.store.save();
      return;
    }
    this.store.data.baseUrls[provider] = cleanBaseUrl(text);
    this.store.save();
  }

  /** Built-in providers plus the ones added from the catalog. */
  providerIds(): ProviderId[] {
    return [...PROVIDER_IDS, ...(Object.keys(this.store.data.catalog) as ProviderId[])];
  }

  /** The address is stored here at connect time, so a later catalog change cannot move a saved key. */
  addCatalogProvider(id: ProviderId, name: string, baseUrl: string): void {
    if (!id.startsWith('md:')) throw new Error('Not a catalog provider');
    if (new URL(baseUrl).protocol !== 'https:') throw new Error('Catalog providers must use https');
    this.store.data.catalog[id] = { name };
    this.store.data.baseUrls[id] = baseUrl;
    this.store.save();
  }

  removeCatalogProvider(id: ProviderId): void {
    delete this.store.data.catalog[id];
    delete this.store.data.baseUrls[id];
    this.store.save();
  }

  /** Validates without saving, so a provider can be tested before anything changes. */
  parseCustomProvider(input: unknown): CustomProviderConfig {
    if (typeof input !== 'object' || !input) throw new Error('Invalid custom provider');
    const { name, baseUrl, modelId } = input as Partial<CustomProviderConfig>;
    const cleanName = assertText(name, 'provider name', 60);
    if (typeof baseUrl !== 'string' || !baseUrl.trim()) throw new Error('Base URL is required');
    const cleanModel = typeof modelId === 'string' && modelId.trim() ? assertText(modelId, 'model id', 160) : undefined;
    return { name: cleanName, baseUrl: cleanBaseUrl(baseUrl.trim()), ...(cleanModel ? { modelId: cleanModel } : {}) };
  }

  removeCustomProvider(): void {
    delete this.store.data.customProvider;
    delete this.store.data.baseUrls.custom;
    this.store.save();
  }

  setCustomProvider(input: unknown): CustomProviderConfig {
    const saved = this.parseCustomProvider(input);
    this.store.data.baseUrls.custom = saved.baseUrl;
    this.store.data.customProvider = saved;
    this.store.save();
    return saved;
  }

  setBudget(provider: ProviderId, budget: unknown): void {
    if (budget === null) {
      delete this.store.data.budgets[provider];
    } else {
      if (typeof budget !== 'object' || !budget) throw new Error('Invalid budget');
      const clean: Budget = {};
      for (const key of ['monthlyTokens', 'monthlyUsd', 'usdPerMInput', 'usdPerMOutput'] as const) {
        const value = (budget as Budget)[key];
        if (value === undefined) continue;
        if (!Number.isFinite(value) || value < 0) throw new Error(`Invalid ${key}`);
        clean[key] = value;
      }
      if (clean.monthlyUsd !== undefined && !(clean.usdPerMInput || clean.usdPerMOutput)) {
        throw new Error('A USD cap needs token prices');
      }
      this.store.data.budgets[provider] = clean;
    }
    this.store.save();
  }

  /** Commands that run without asking in this project. */
  allowedCommands(workspaceDir: string): string[] {
    return this.store.data.allowedCommands[path.resolve(workspaceDir)] ?? [];
  }

  allowCommand(workspaceDir: string, pattern: string): void {
    const key = path.resolve(workspaceDir);
    const list = this.store.data.allowedCommands[key] ?? [];
    if (list.includes(pattern)) return;
    if (list.length >= 100) throw new Error('A project can keep at most 100 always-allowed commands');
    this.store.data.allowedCommands[key] = [...list, pattern];
    this.store.save();
  }

  removeAllowedCommand(workspaceDir: unknown, pattern: unknown): void {
    const key = path.resolve(assertText(workspaceDir, 'workspace path', 500));
    const list = (this.store.data.allowedCommands[key] ?? []).filter((p) => p !== pattern);
    if (list.length) this.store.data.allowedCommands[key] = list;
    else delete this.store.data.allowedCommands[key];
    this.store.save();
  }

  /** The check command the user set for this project, if any. */
  checkCommand(workspaceDir: string): string | null {
    return this.store.data.checkCommands[path.resolve(workspaceDir)] ?? null;
  }

  /** An empty command goes back to detection. */
  setCheckCommand(workspaceDir: string, command: string): void {
    const key = path.resolve(workspaceDir);
    if (command.trim()) this.store.data.checkCommands[key] = command.trim();
    else delete this.store.data.checkCommands[key];
    this.store.save();
  }

  updateSkills(change: (skills: Stored['skills']) => void): void {
    change(this.store.data.skills);
    this.store.save();
  }
}
