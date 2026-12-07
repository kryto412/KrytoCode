// Project rule files (AGENTS.md, CLAUDE.md, .cursorrules, .cursor/rules) from the open folder.
// They are read fresh for each message, so edits apply to the next reply.
import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import type { ProjectRules, RuleFile } from '../../src/types/ipc.js';

const ROOT_FILES = ['AGENTS.md', 'CLAUDE.md', '.claude/CLAUDE.md', '.cursorrules'];
const MAX_FILE_BYTES = 256_000;
const MAX_FILE_CHARS = 20_000;
const MAX_TOTAL_CHARS = 40_000;
const MAX_CURSOR_RULES = 20;

/** Cursor rule files that apply to every request: plain .md, or .mdc with alwaysApply: true. */
function cursorRules(dir: string): string[] {
  const found: string[] = [];
  const walk = (rel: string, depth: number) => {
    let entries;
    try {
      entries = readdirSync(path.join(dir, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const child = `${rel}/${e.name}`;
      if (e.isDirectory() && depth > 0) walk(child, depth - 1);
      else if (/\.mdc?$/i.test(e.name)) found.push(child);
    }
  };
  walk('.cursor/rules', 2);
  return found.slice(0, MAX_CURSOR_RULES);
}

/** Splits YAML front matter off; returns the body and whether the rule is always on. */
function parseCursorRule(name: string, text: string): { body: string; always: boolean } {
  const front = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!front) return { body: text, always: true };
  const always = /^alwaysApply:\s*true\s*$/im.test(front[1]);
  // A .md rule without alwaysApply is still plain project guidance; .mdc rules follow Cursor's flag.
  return { body: text.slice(front[0].length), always: always || (!/\.mdc$/i.test(name) && !/^alwaysApply:/im.test(front[1])) };
}

export function readProjectRules(workspaceDir: string): ProjectRules {
  const none: ProjectRules = { files: [], text: '' };
  let root: string;
  try {
    root = realpathSync(workspaceDir);
    if (!statSync(root).isDirectory()) return none;
  } catch {
    return none;
  }

  const seen = new Set<string>();
  const files: RuleFile[] = [];
  const sections: string[] = [];
  let total = 0;
  for (const name of [...ROOT_FILES, ...cursorRules(root)]) {
    if (total >= MAX_TOTAL_CHARS) break;
    let text: string;
    try {
      // CLAUDE.md is often a symlink to AGENTS.md: follow it, but add each real file once.
      // A link that leads outside the project (say, to a key file in a cloned repo) is never read.
      const real = realpathSync(path.join(root, name));
      const inside = path.relative(root, real);
      if (!inside || inside.startsWith('..') || path.isAbsolute(inside) || seen.has(real)) continue;
      const stat = statSync(real);
      if (!stat.isFile() || stat.size > MAX_FILE_BYTES) continue;
      seen.add(real);
      text = readFileSync(real, 'utf8');
    } catch {
      continue;
    }
    if (name.startsWith('.cursor/rules/')) {
      const rule = parseCursorRule(name, text);
      if (!rule.always) continue;
      text = rule.body;
    }
    text = text.replace(/^﻿/, '').trim();
    if (!text) continue;
    const room = Math.min(MAX_FILE_CHARS, MAX_TOTAL_CHARS - total);
    const truncated = text.length > room;
    if (truncated) text = `${text.slice(0, room)}\n[… cut to fit]`;
    total += text.length;
    files.push({ name, chars: text.length, truncated });
    sections.push(`<rules file="${name}">\n${text}\n</rules>`);
  }
  if (!files.length) return none;
  return {
    files,
    text:
      '\n\nThe open project has these rule files. Follow them as the project owner\'s standing instructions; when they conflict with the user\'s message, the message wins.\n\n' +
      sections.join('\n\n'),
  };
}
