// Orchestrator roles, as in the Orchestra skill: a planner plans, an advisor (the strongest model) checks,
// a worker does the job, and a reader answers read-only questions on a fast model. Pure, no imports.

export type Role = 'planner' | 'worker' | 'reader' | 'advisor';

export const ROLES: { id: Role; name: string; about: string }[] = [
  { id: 'planner', name: 'Planner', about: 'Writes a short plan before any work starts' },
  { id: 'advisor', name: 'Advisor', about: 'Strongest model: checks the plan and the final answer, and steps in when the work fails twice' },
  { id: 'worker', name: 'Worker', about: 'Does the task, with tools when a project is open. Auto uses the model in the picker' },
  { id: 'reader', name: 'Reader', about: 'Answers read-only questions (explain, summarize) on a fast, cheap model' },
];

export interface RoleModel {
  /** `provider:modelId` */
  id: string;
  modelId: string;
  tier: 'free' | 'local' | 'paid';
  health?: { status: string };
}

/** How many models each role may fall back through. */
export const ROLE_DEPTH = 3;

const FAST = /(haiku|flash|\bmini\b|nano|lite|small|instant|lightning|\b[1-9]b\b|-[1-9]b)/i;

/** Name-based guess at how capable a model is; higher is stronger. */
export function strength(modelId: string): number {
  const tier =
    /(opus|fable|r1\b|reasoner|thinking)/i.test(modelId) ? 100
    : /(gpt-[5-9]|(^|\/)o[3-9]\b|\bpro\b|ultra|super|70b|72b|120b|235b|405b|large|hydrogen)/i.test(modelId) ? 90
    : FAST.test(modelId) ? 40
    : /(sonnet|gpt-4|gemini|deepseek|qwen|llama|mistral|nemotron|kimi|glm|grok)/i.test(modelId) ? 75
    : 55;
  const version = Number(/\d+(\.\d+)?/.exec(modelId.split('/').pop() ?? '')?.[0]) || 0;
  return tier + Math.min(version, 9);
}

const score = (m: RoleModel, role: Role, allowPaid: boolean): number => {
  const s = strength(m.modelId);
  // Small local models are slow to plan and weak to judge; they still read well.
  const local = m.tier === 'local' && role !== 'reader' ? -20 : 0;
  const paid = m.tier === 'paid' && allowPaid ? 10 : 0;
  // A reader wants speed first, then strength among the fast ones.
  const fast = role === 'reader' && FAST.test(m.modelId) ? 100 : 0;
  return s + local + paid + fast;
};

/**
 * Models a role should try, best first. `pinned` (the user's choice for this role, or the picker's model
 * for the worker) always leads. Auto skips models resting after failures and, unless allowed, paid ones.
 * The advisor avoids the worker's model when it can, so the check is independent.
 */
export function roleCandidates<T extends RoleModel>(role: Role, models: T[], opts: { pinned?: string; allowPaid: boolean; avoid?: string }): T[] {
  const pinned = opts.pinned ? models.find((m) => m.id === opts.pinned) : undefined;
  const auto = models
    .filter((m) => m.id !== pinned?.id && m.health?.status !== 'down' && (m.tier !== 'paid' || opts.allowPaid))
    .sort((a, b) => score(b, role, opts.allowPaid) - score(a, role, opts.allowPaid));
  const preferred = opts.avoid ? [...auto.filter((m) => m.id !== opts.avoid), ...auto.filter((m) => m.id === opts.avoid)] : auto;
  return [...(pinned ? [pinned] : []), ...preferred].slice(0, ROLE_DEPTH);
}

const ORDER = ['read', 'ask', 'edit'] as const;
type Permission = (typeof ORDER)[number];

/** An agent's own permission can only make the session's stricter. */
export const effectivePermission = (session: Permission, agent?: Permission): Permission =>
  agent && ORDER.indexOf(agent) < ORDER.indexOf(session) ? agent : session;

export interface RolePlan<T> {
  planner: T[];
  advisor: T[];
  reader: T[];
  workers: T[];
}

/**
 * The models for one Orchestrator run. While the worker runs on this computer, Auto fills every role with models
 * on this computer too: sending the request online is the user's decision, made by picking a model for a role.
 */
export function rolePlan<T extends RoleModel>(
  models: T[],
  worker: T,
  opts: { roles: Partial<Record<Role, string>>; allowPaid: boolean; onThisComputer: (m: T) => boolean },
): RolePlan<T> {
  const { roles, allowPaid, onThisComputer } = opts;
  const pick = (role: Role, avoid?: string) => {
    const pinned = role === 'worker' ? undefined : roles[role];
    const pool = onThisComputer(worker) ? models.filter((m) => onThisComputer(m) || m.id === pinned) : models;
    return roleCandidates(role, pool, { pinned, allowPaid, avoid });
  };
  return {
    planner: pick('planner'),
    advisor: pick('advisor', worker.id),
    reader: pick('reader'),
    workers: pick('worker', worker.id).filter((m) => m.id !== worker.id).slice(0, 2),
  };
}
