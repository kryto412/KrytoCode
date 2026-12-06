import type { Prefs, SkillMode } from '../../types';

export interface Entry {
  id: string;
  name: string;
  about: string;
}

export const MCPS: Entry[] = [
  { id: 'mcp.context7', name: 'Context7', about: 'Up-to-date library documentation' },
  { id: 'mcp.playwright', name: 'Playwright', about: 'Drive a browser for QA checks' },
  { id: 'mcp.github', name: 'GitHub', about: 'Issues, pull requests and repositories' },
  { id: 'mcp.filesystem', name: 'Filesystem', about: 'Read and write inside the project' },
  { id: 'mcp.sqlite', name: 'SQLite', about: 'Query local databases' },
];

/** Skills are plain instructions added to one request; nothing is installed. */
export const SKILLS: (Entry & { trigger: RegExp; prompt: string })[] = [
  {
    id: 'skill.systematic-debugging',
    name: 'systematic-debugging',
    about: 'Reproduce, find the root cause, then fix',
    trigger: /\b(debug|bug|error|crash|fail(s|ed|ing)?|broken)\b/i,
    prompt: 'Debug systematically: reproduce the problem, gather evidence, state the root cause, then propose the smallest fix and how to verify it.',
  },
  {
    id: 'skill.ui-polish',
    name: 'ui-polish',
    about: 'Spacing, states and accessibility',
    trigger: /\b(ui|ux|css|layout|design|style|animation)\b/i,
    prompt: 'Polish UI work: check spacing, hierarchy, hover, focus and empty states, contrast and keyboard access.',
  },
  {
    id: 'skill.code-review',
    name: 'code-review',
    about: 'Checklist for reading diffs',
    trigger: /\b(review|diff|pull request|pr)\b/i,
    prompt: 'Review code for correctness bugs first, then security, then simplification. Cite the exact lines and rank findings by severity.',
  },
  {
    id: 'skill.test-writer',
    name: 'test-writer',
    about: 'Focused tests for behaviour',
    trigger: /\btests?\b/i,
    prompt: 'Write focused tests that check behaviour, cover edge cases and failure paths, and fail for the right reason.',
  },
];

export function skillMode(prefs: Prefs, id: string): SkillMode {
  const chosen = prefs.skillModes[id];
  if (chosen) return chosen;
  // Built-ins keep what the old switches said; folder skills stay off until chosen.
  if (!id.startsWith('skill.')) return 'off';
  return prefs.flags[id] ? 'always' : prefs.autoSkills ? 'auto' : 'off';
}

export function skillPrompt(prefs: Prefs, message: string): { text: string; names: string[] } {
  const used = SKILLS.filter((s) => {
    const mode = skillMode(prefs, s.id);
    return mode === 'always' || (mode === 'auto' && s.trigger.test(message));
  });
  return { text: used.map((s) => `\n\nSkill ${s.name}: ${s.prompt}`).join(''), names: used.map((s) => s.name) };
}

/** Skills from the user's own folders. Their text stays with the desktop backend until asked for. */
export async function folderSkills(prefs: Prefs, message: string): Promise<{ text: string; names: string[] }> {
  const none = { text: '', names: [] };
  const on = Object.entries(prefs.skillModes).filter(([id, mode]) => !id.startsWith('skill.') && mode !== 'off');
  if (!window.krytocode || !on.length) return none;
  return window.krytocode.skills.context(message, Object.fromEntries(on)).catch(() => none);
}
