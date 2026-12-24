import type { Agent, Playbook, Prefs, Thread } from './types';
import { msg } from './lib/i18n.ts';

/** An empty modelId means "use the first free model". */
const agent = (id: string, name: string, about: string): Agent => ({ id, name, about, modelId: '' });

export const AGENTS: Agent[] = [
  agent('default', msg('Default'), msg('General help')),
  agent('orchestrator', msg('Conductor'), msg('Routes work to the others')),
  agent('build', msg('Build'), msg('Writes and edits code')),
  agent('plan', msg('Plan'), msg('Breaks goals into steps')),
  agent('architect', msg('Architect'), msg('Designs system shape')),
  agent('debugger', msg('Debugger'), msg('Reproduces and fixes')),
  agent('teacher', msg('Teacher'), msg('Explains what changed')),
];

export const THREADS: Thread[] = [];

export const DEFAULT_PREFS: Prefs = {
  theme: 'quiet',
  permission: 'ask',
  autoSkills: true,
  skillModes: {},
  freeFailover: true,
  roles: {},
  allowPaidAuto: false,
  showRestingModels: false,
  sendKey: 'enter',
  whileBusy: 'queue',
  flags: { 'notify.done': true, 'notify.approval': true },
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
