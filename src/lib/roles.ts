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

/**
 * The user's choice for a role (a full `provider:id`). With none, Hard gets the strongest free model;
 * Easy returns nothing so the app's existing default (kilo-auto, then local, then free) applies.
 */
export function modelForRole(role: Role, models: Model[], chosen?: string): Model | undefined {
  return (chosen ? models.find((m) => m.id === chosen) : undefined) ?? (role === 'hard' ? defaultFor('hard', models) : undefined);
}
