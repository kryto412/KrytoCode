import type { Model } from '../types';

/** Agents that plan and reason use the Hard model; everything else (coding, quick questions) uses the Easy one. */
export const HARD_AGENTS = new Set(['orchestrator', 'plan', 'architect']);
export type Role = 'hard' | 'easy';
export const roleOf = (agentId: string): Role => (HARD_AGENTS.has(agentId) ? 'hard' : 'easy');

const SMALL = /(flash|lite|mini|nano|small|fast|instant|lightning|auto)/i;
const BIG = /(big-pickle|ultra|super|pro\b|large|reason|think|397b|405b|120b|70b|72b|550b|deepseek|qwen|gpt-5|opus)/i;

/** Higher is a stronger thinker. Names only, because free catalogs carry no benchmark data. */
export function hardScore(m: Model): number {
  const size = Number(/(\d{2,3})b\b/i.exec(m.id)?.[1]) || 0;
  return (BIG.test(m.id) ? 100 : 0) + Math.min(size, 600) / 10 - (SMALL.test(m.id) ? 60 : 0);
}

/** Higher is a better fit for quick code and simple jobs: small, fast, still able to write code. */
export function easyScore(m: Model): number {
  return (SMALL.test(m.id) ? 100 : 0) + (/(coder|code)/i.test(m.id) ? 20 : 0) - Math.min(Number(/(\d{2,3})b\b/i.exec(m.id)?.[1]) || 0, 600) / 20;
}

const best = (list: Model[], score: (m: Model) => number): Model | undefined => [...list].sort((a, b) => score(b) - score(a))[0];

/** Where a role's model comes from when the user has not chosen one: free first, then local, then anything. */
export function defaultFor(role: Role, models: Model[]): Model | undefined {
  const up = models.filter((m) => m.health?.status !== 'down');
  const pool = up.filter((m) => m.tier === 'free').length ? up.filter((m) => m.tier === 'free') : up.filter((m) => m.tier === 'local').length ? up.filter((m) => m.tier === 'local') : up.length ? up : models;
  return best(pool, role === 'hard' ? hardScore : easyScore);
}

/** True when the model runs here, so nothing the user writes leaves this computer. Ollama lists its cloud models as local too. */
export const onThisComputer = (m: Model): boolean => m.tier === 'local' && !/[-:]cloud$/.test(m.modelId);

/**
 * The model used when the user has not picked one. A model on this computer always comes first, even while it
 * rests after an error. `stayLocal` means one was in use before: then no model is returned rather than an online one,
 * because going online is the user's decision.
 */
export function defaultModel(role: Role, models: Model[], stayLocal = false): Model | undefined {
  const up = models.filter((m) => m.health?.status !== 'down');
  const here = up.some(onThisComputer) ? up.filter(onThisComputer) : models.filter(onThisComputer);
  if (here.length) return role === 'hard' ? best(here, hardScore) : here[0];
  if (stayLocal) return undefined;
  if (role === 'hard') return defaultFor('hard', models);
  return up.find((m) => m.id === 'kilo:kilo-auto/free') ?? up.find((m) => m.tier === 'local') ?? up.find((m) => m.tier === 'free') ?? up[0] ?? models[0];
}

/** The model for small side jobs, such as Side Chat and compacting. With no model in use, nothing is sent anywhere. */
export const helperModel = (models: Model[], inUse: Model | undefined): Model | undefined =>
  models.find(onThisComputer) ?? (inUse && (models.find((m) => m.provider === 'groq') ?? models.find((m) => m.tier === 'free') ?? inUse));

/** The user's choice for a role (a full `provider:id`), or the default when there is none or it no longer exists. */
export const modelForRole = (role: Role, models: Model[], chosen?: string, stayLocal = false): Model | undefined =>
  (chosen ? models.find((m) => m.id === chosen) : undefined) ?? defaultModel(role, models, stayLocal);
