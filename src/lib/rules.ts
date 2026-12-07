import type { ProjectRules } from '../types/ipc';

const none: ProjectRules = { files: [], text: '' };

/** The open project's rule files (AGENTS.md, CLAUDE.md, .cursorrules, .cursor/rules). Desktop only. */
export function projectRules(workspaceDir: string | null | undefined): Promise<ProjectRules> {
  if (!workspaceDir || !window.krytocode?.rules) return Promise.resolve(none);
  return window.krytocode.rules.read(workspaceDir).catch(() => none);
}
