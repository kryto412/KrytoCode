import type { LlmProvider } from './lib/llm';
import type { Role } from './lib/roles';
import type { EffortLevel, ModelHealthEntry, Usage } from './types/ipc';

export type { EffortLevel };

export type Mode = 'chat' | 'project' | 'automation';
export type Tier = 'free' | 'local' | 'paid';
export type ThemeId = 'obsidian' | 'light' | 'midnight' | 'sand' | 'nord' | 'rose';

/** Never, only when the message matches, or on every message. */
export type SkillMode = 'off' | 'auto' | 'always';

export interface Model {
  /** `provider:modelId`, unique across providers. */
  id: string;
  modelId: string;
  name: string;
  provider: LlmProvider;
  tier: Tier;
  /** How its recent replies went; absent for a model not used yet. */
  health?: ModelHealthEntry;
}

export interface Agent {
  id: string;
  name: string;
  about: string;
  modelId: string;
  /** Caps the session's permission for this agent: it can only make it stricter. */
  permission?: 'edit' | 'ask' | 'read';
}

export interface Message {
  id: number;
  from: 'user' | 'agent';
  text: string;
  agent?: string;
  tier?: Tier;
  /** The model that wrote this reply, so it can be shown in that vendor's style. */
  provider?: LlmProvider;
  modelId?: string;
  modelName?: string;
  error?: boolean;
  setup?: boolean;
  checkpoint?: { workspaceDir: string; filesCount: number };
  /** Names of the skills added to the request behind this reply. */
  skills?: string[];
  /** Tokens the provider reported for this reply, across every tool round. */
  usage?: Usage;
  /** Project rule files (AGENTS.md, CLAUDE.md, ...) added to the request behind this reply. */
  rules?: string[];
}

export interface Thread {
  id: string;
  folder: string;
  title: string;
  forkedFrom?: { id: string; title: string };
  status?: 'working' | 'done' | 'review';
  worktree?: { path: string; branch: string };
}

export interface Playbook {
  id: string;
  name: string;
  agentId?: string;
  steps: string[];
  builtin?: boolean;
}

export interface Prefs {
  theme: ThemeId;
  permission: 'ask' | 'edit' | 'read';
  /** Old global switch; now only the default for built-in skills with no choice yet. */
  autoSkills: boolean;
  /** Keyed by built-in skill id, or by SKILL.md path for folder skills. */
  skillModes: Record<string, SkillMode>;
  freeFailover: boolean;
  /** Orchestrator role -> `provider:modelId`; missing or '' means Auto. */
  roles: Partial<Record<Role, string>>;
  /** Let Auto pick paid models for the Orchestrator roles. */
  allowPaidAuto: boolean;
  /** Show models resting after failed checks or replies in the picker. */
  showRestingModels: boolean;
  sendKey: 'enter' | 'mod-enter';
  whileBusy: 'queue' | 'interrupt';
  /** Skills set to always on, keyed by id. */
  flags: Record<string, boolean>;
  disabledProviders: LlmProvider[];
  hiddenModelIds: string[];
  /** Hex colour, or '' to use the theme's own accent. */
  accent: string;
  density: 'comfortable' | 'compact';
  fontSize: 'small' | 'medium' | 'large';
  showQuotaIndicator: boolean;
  quotaIndicatorMode: 'auto' | 'tokens' | 'off';
  showNextSteps: boolean;
  clipboardErrorHint: boolean;
  quickAskShortcut: string;
  customMcps: { name: string; command: string }[];
}
