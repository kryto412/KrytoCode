import type { Agent, Mode, Playbook, Prefs, ThemeId, Thread } from './types';

/** An empty modelId means "use the first free model". */
const agent = (id: string, name: string, about: string): Agent => ({ id, name, about, modelId: '' });

export const AGENTS: Agent[] = [
  agent('default', 'Default', 'General help'),
  agent('orchestrator', 'Orchestrator', 'Routes work to the others'),
  agent('build', 'Build', 'Writes and edits code'),
  agent('plan', 'Plan', 'Breaks goals into steps'),
  agent('architect', 'Architect', 'Designs system shape'),
  agent('debugger', 'Debugger', 'Reproduces and fixes'),
  agent('teacher', 'Teacher', 'Explains what changed'),
];

export const THREADS: Thread[] = [];

export const MODES: Record<Mode, { label: string; heading: string; suggestions: { title: string; prompt: string }[] }> = {
  chat: {
    label: 'Chat',
    heading: 'What are we working on?',
    suggestions: [
      { title: 'Explain code', prompt: 'Explain how this module works: ' },
      { title: 'Debug an error', prompt: 'Help me debug this error: ' },
      { title: 'Compare options', prompt: 'Compare these two approaches: ' },
    ],
  },
  project: {
    label: 'Project',
    heading: 'What should we build?',
    suggestions: [
      { title: 'Plan a feature', prompt: 'Plan the steps to add ' },
      { title: 'Review the diff', prompt: 'Review my working changes for bugs.' },
      { title: 'Write tests', prompt: 'Write tests for ' },
    ],
  },
  automation: {
    label: 'Automation',
    heading: 'What should run for you?',
    suggestions: [
      { title: 'Nightly checks', prompt: 'Every night, run the build and report failures.' },
      { title: 'Dependency watch', prompt: 'Each week, list outdated dependencies.' },
      { title: 'Release notes', prompt: 'On each tag, draft release notes.' },
    ],
  },
};

export const THEMES: { id: ThemeId; name: string }[] = [
  { id: 'obsidian', name: 'Obsidian Dark' },
  { id: 'light', name: 'Crisp Light' },
  { id: 'midnight', name: 'Midnight Slate' },
  { id: 'sand', name: 'Warm Sand' },
  { id: 'nord', name: 'Nord Frost' },
  { id: 'rose', name: 'Graphite Rose' },
];

export const DEFAULT_PREFS: Prefs = {
  theme: 'obsidian',
  permission: 'ask',
  autoSkills: true,
  skillModes: {},
  freeFailover: true,
  roles: {},
  allowPaidAuto: false,
  showRestingModels: false,
  sendKey: 'enter',
  whileBusy: 'queue',
  flags: {},
  disabledProviders: [],
  hiddenModelIds: [],
  accent: '',
  density: 'comfortable',
  fontSize: 'medium',
  showQuotaIndicator: true,
  quotaIndicatorMode: 'auto',
  showNextSteps: true,
  clipboardErrorHint: true,
  quickAskShortcut: 'Alt+Space',
  customMcps: [],
};

export const STARTER_PLAYBOOKS: Playbook[] = [
  {
    id: 'pb-precommit',
    name: 'Pre-Commit Check',
    agentId: 'architect',
    builtin: true,
    steps: [
      'Review my recent changes for bugs, edge cases, and dead code.',
      'Suggest minimal, high-value tests for the changed behavior.',
    ],
  },
  {
    id: 'pb-bughunt',
    name: 'Bug Hunt',
    agentId: 'debugger',
    builtin: true,
    steps: [
      'Analyze the root cause of the issue and list the most likely failure points.',
      'Propose the smallest safe fix with exact verification steps.',
    ],
  },
  {
    id: 'pb-handoff',
    name: 'Clean Handoff',
    agentId: 'teacher',
    builtin: true,
    steps: [
      'Summarize what changed, key architectural decisions, and any remaining TODOs in 5 concise bullets.',
    ],
  },
];
