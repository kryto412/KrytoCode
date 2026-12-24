import type { Language } from './lib/i18n';
import type { LlmProvider } from './lib/llm';
import type { Role } from './lib/orchestratorRoles';
import type { EffortLevel, ModelHealthEntry, Usage } from './types/ipc';

export type { EffortLevel };

export type Tier = 'free' | 'local' | 'paid';
export type ThemeId = 'quiet' | 'quiet-light' | 'obsidian' | 'light' | 'midnight' | 'sand' | 'nord' | 'rose';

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

/** A file added to a message, with the text the model reads. */
export interface Attachment {
  name: string;
  text: string;
}

export interface Message {
  id: number;
  /** When the user sent it. */
  at?: number;
  from: 'user' | 'agent';
  text: string;
  attachments?: Attachment[];
  agent?: string;
  tier?: Tier;
  /** The model that wrote this reply, so it can be shown in that vendor's style. */
  provider?: LlmProvider;
  modelId?: string;
  modelName?: string;
  /** The model picked for this reply when another one had to answer instead, and why. */
  fallbackFrom?: { name: string; reason: string };
  error?: boolean;
  setup?: boolean;
  checkpoint?: {
    workspaceDir: string;
    filesCount: number;
    /** Lines gained and lost in each file. Missing in chats from older versions. */
    files?: FileCount[];
    /** Absent on older replies whose checkpoint count included unchanged files. */
    check?: { state: 'idle' | 'running' | 'passed' | 'failed' | 'unconfigured' | 'unavailable'; command?: string; detail?: string };
    reverted?: boolean;
    /** The user reviewed the change and kept it. */
    kept?: boolean;
    /** What each part does in plain words, by `partKey` (lib/explain.ts). */
    explained?: Record<string, string>;
  };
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
  /** The project folder this task works in; null for none. Absent on tasks from older versions. */
  workspace?: string | null;
}

export interface Playbook {
  id: string;
  name: string;
  agentId?: string;
  steps: string[];
  builtin?: boolean;
}

export interface Prefs {
  /** Unset: the same as Windows. */
  language?: Language;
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
  /** Notification switches and skills set to always on, keyed by id. */
  flags: Record<string, boolean>;
  disabledProviders: LlmProvider[];
  hiddenModelIds: string[];
  /** Full `provider:id` of the model for thinking and planning; empty means the best free one. */
  hardModelId?: string;
  /** Full `provider:id` of the model for coding and quick jobs; empty means a fast free one. */
  easyModelId?: string;
  /** Names the user gave the two roles; empty uses "Thinker" and "Coder". */
  hardName?: string;
  easyName?: string;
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

export interface FileCount {
  path: string;
  add: number;
  del: number;
}
