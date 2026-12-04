// Adaptive router: pure functions, no I/O. Only ever picks from connected providers.
import type { AgentConfig, ModelInfo, ModelRef, Permission, ProviderId, RouteStep } from '../../src/types/ipc.js';

const RULES: { agentId: string; pattern: RegExp }[] = [
  { agentId: 'debugger', pattern: /\b(debug|bug|fix(es|ed)?|error|crash(es|ed)?|failing|fails?|broken|leak|regression|stack ?trace|reproduce)\b/gi },
  { agentId: 'architect', pattern: /\b(architect(ure)?|design|schema|trade-?offs?|structure|scal(e|ing|able)|review|interface)\b/gi },
  { agentId: 'plan', pattern: /\b(plan|roadmap|steps?|break ?down|scope|milestones?|estimate)\b/gi },
  { agentId: 'build', pattern: /\b(build|implement|add|create|write|refactor|rename|migrate|tests?|update|wire)\b/gi },
  { agentId: 'teacher', pattern: /\b(explain|teach|why|how does|walk me through|document|summari[sz]e|handoff)\b/gi },
];
const COMMANDS: Record<string, string> = { '/review': 'architect', '/fix': 'debugger', '/handoff': 'teacher', '/plan': 'plan' };
const CODE_AGENTS = new Set(['build', 'debugger']);
const THINKING_AGENTS = new Set(['orchestrator', 'plan', 'architect']);
const MAX_STEPS = 5;

export interface Subtask {
  agentId: string;
  task: string;
  matched: string[];
}

export function classify(prompt: string): Subtask[] {
  const first = prompt.trim().split(/\s/)[0];
  if (Object.hasOwn(COMMANDS, first)) return [{ agentId: COMMANDS[first], task: prompt.trim(), matched: [first] }];

  const clauses = prompt.split(/\n+|;|(?<=[.!?])\s+|,?\s+(?:and )?then\s+/i).map((c) => c.trim()).filter(Boolean);
  const steps: Subtask[] = [];
  for (const task of clauses) {
    let best: Subtask = { agentId: 'default', task, matched: [] };
    for (const rule of RULES) {
      const matched = (task.match(rule.pattern) ?? []).map((m) => m.toLowerCase());
      if (matched.length > best.matched.length) best = { agentId: rule.agentId, task, matched };
    }
    const last = steps.at(-1);
    // A clause with no signal is context for its neighbour, not a separate job.
    if (last && (best.agentId === last.agentId || !best.matched.length || steps.length === MAX_STEPS)) {
      last.task += ` ${task}`;
      last.matched.push(...best.matched);
    } else if (last && !last.matched.length) {
      steps[steps.length - 1] = { ...best, task: `${last.task} ${task}` };
    } else {
      steps.push(best);
    }
  }
  return steps;
}

export interface ConnectedProvider {
  provider: ProviderId;
  /** Empty when the provider is connected but its list could not be fetched. */
  models: ModelInfo[];
}

export interface RouteSettings {
  agents: Record<string, AgentConfig>;
  localFirst: boolean;
  /** 'default' (one direct call), 'orchestrator' (split), or any agent id. */
  agentId?: string;
  /** The model selected in the picker. */
  model?: ModelRef;
  /** Session-wide cap; can only lower an agent's permission. */
  permission?: Permission;
}

/** Name-based heuristic; higher is stronger. */
export function strength({ id, free }: ModelInfo): number {
  const tier =
    /(haiku|flash|\bmini\b|nano|lite|small|instant)/i.test(id) ? 30
    : /(opus|fable|r1\b|reasoner|thinking)/i.test(id) ? 100
    : /(gpt-[5-9]|(^|\/)o[3-9]|\bpro\b|ultra|70b|72b|405b|large)/i.test(id) ? 90
    : /(sonnet|gpt-4|gemini|deepseek|qwen|llama-3\.3|mistral)/i.test(id) ? 75
    : 50;
  const version = Number(/\d+([.-]\d)?/.exec(id)?.[0].replace('-', '.')) || 0;
  return (free ? tier - 25 : tier) + Math.min(version, 9);
}

const strongest = (models: ModelInfo[]): ModelInfo | undefined => [...models].sort((a, b) => strength(b) - strength(a))[0];

export function orchestratePrompt(prompt: string, connectedProviders: ConnectedProvider[], settings: RouteSettings): RouteStep[] {
  const all = connectedProviders.flatMap((c) => c.models);
  const cloud = all.filter((m) => !m.local);
  const freeCloud = cloud.filter((m) => m.free);
  const localModels = all.filter((m) => m.local);
  const localCoder = strongest(localModels.filter((m) => m.coding));
  const fastestFreeCoder =
    localCoder ??
    strongest(freeCloud.filter((m) => m.coding)) ??
    freeCloud.find((m) => m.provider === 'groq') ??
    strongest(freeCloud);

  const usable = (ref: ModelRef) => {
    const found = connectedProviders.find((c) => c.provider === ref.provider);
    if (!found) return false;
    // OpenRouter's cache holds only free models, so a paid id is the user's explicit choice.
    if (ref.provider === 'openrouter') return true;
    // An empty cloud list means "unknown", so an explicit choice is allowed through.
    if (!found.models.length) return !['ollama', 'lmstudio', 'llamacpp'].includes(ref.provider);
    return found.models.some((m) => m.id === ref.modelId);
  };
  const refOf = (m: ModelInfo): ModelRef => ({ provider: m.provider, modelId: m.id });

  const mode = settings.agentId ?? 'default';
  const orchestrating = mode === 'orchestrator';

  const pick = (agentId: string, agent: AgentConfig): { ref: ModelRef; reason: string } => {
    const assigned = agent.provider && agent.modelId ? { provider: agent.provider, modelId: agent.modelId } : null;
    if (agent.locked && assigned) {
      if (!usable(assigned)) throw new Error(`${agent.name} is locked to ${assigned.modelId}, which is not connected`);
      return { ref: assigned, reason: 'locked' };
    }
    if (orchestrating && CODE_AGENTS.has(agentId)) {
      if (settings.localFirst && localCoder) return { ref: refOf(localCoder), reason: 'local-first code' };
      if (fastestFreeCoder) return { ref: refOf(fastestFreeCoder), reason: fastestFreeCoder.local ? 'local code' : 'fastest free coder' };
    }
    // In Default mode the picker wins over the agent's stored preference.
    const preferPicker = mode === 'default' && settings.model;
    if (assigned && !preferPicker && usable(assigned)) return { ref: assigned, reason: 'agent model' };
    if (orchestrating && THINKING_AGENTS.has(agentId)) {
      const best = strongest(freeCloud) ?? strongest(cloud);
      if (best) return { ref: refOf(best), reason: best.free ? 'best free reasoning' : 'strongest cloud' };
    }
    if (settings.model) {
      if (!usable(settings.model)) throw new Error(`${settings.model.modelId} is not connected`);
      return { ref: settings.model, reason: 'selected model' };
    }
    const fallback = localCoder ?? strongest(localModels) ?? strongest(cloud);
    if (!fallback) throw new Error('No model is connected. Start LM Studio or Ollama, or add an API key.');
    return { ref: refOf(fallback), reason: 'best available' };
  };

  // Default mode and a named agent are one direct call: no classification, no extra agents.
  const subtasks = orchestrating ? classify(prompt) : [{ agentId: mode, task: prompt, matched: [] }];

  return subtasks.map(({ agentId, task, matched }) => {
    if (!Object.hasOwn(settings.agents, agentId)) throw new Error(`Unknown agent: ${agentId}`);
    const agent = settings.agents[agentId];
    const { ref, reason } = pick(agentId, agent);
    const permission: Permission = settings.permission === 'read' ? 'read' : agent.permission;
    return { agentId, task, matched, ...ref, permission, reason };
  });
}
