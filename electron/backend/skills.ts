// Reads SKILL.md files from trusted folders. Read-only: nothing is installed or copied.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

export interface Skill {
  id: string;
  name: string;
  description: string;
  path: string;
  body: string;
}

const MAX_BYTES = 64_000;
const MAX_INJECT_CHARS = 12_000;
const MAX_MATCHES = 2;
const STOPWORDS = new Set('the and for with this that use when from your you are can how what our any all not have has into about'.split(' '));

const words = (text: string) =>
  new Set(text.toLowerCase().match(/[a-z0-9]{3,}/g)?.filter((w) => !STOPWORDS.has(w)) ?? []);

function walk(dir: string, depth: number, found: string[]): void {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    // Symlinks report neither isFile nor isDirectory here, so they cannot escape the folder.
    if (entry.isFile() && entry.name === 'SKILL.md') found.push(full);
    else if (entry.isDirectory() && depth > 0 && entry.name !== 'node_modules') walk(full, depth - 1, found);
  }
}

export function scanSkills(dirs: string[]): Skill[] {
  const files: string[] = [];
  for (const dir of dirs) walk(dir, 3, files);
  const skills: Skill[] = [];
  for (const file of new Set(files)) {
    try {
      if (statSync(file).size > MAX_BYTES) continue;
      const text = readFileSync(file, 'utf8');
      const front = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
      const field = (key: string) =>
        new RegExp(`^${key}:[ \\t]*(.+)$`, 'm').exec(front?.[1] ?? '')?.[1].trim().replace(/^["']|["']$/g, '');
      const name = field('name') ?? path.basename(path.dirname(file));
      skills.push({ id: file, name, description: field('description') ?? '', path: file, body: text.slice(front?.[0].length ?? 0) });
    } catch {
      // unreadable file: skip
    }
  }
  return skills;
}

/** Pinned skills first, then the best keyword matches. */
export function matchSkills(skills: Skill[], prompt: string, pinned: string[]): Skill[] {
  const asked = words(prompt);
  const score = (skill: Skill) => {
    const name = words(skill.name);
    const description = words(skill.description);
    let total = 0;
    for (const w of asked) total += name.has(w) ? 3 : description.has(w) ? 1 : 0;
    return total;
  };
  const matched = skills
    .filter((s) => !pinned.includes(s.id))
    .map((skill) => ({ skill, score: score(skill) }))
    .filter((m) => m.score >= 3)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_MATCHES)
    .map((m) => m.skill);
  return [...skills.filter((s) => pinned.includes(s.id)), ...matched];
}

/** What the user switched on: every 'always' skill, plus the best 'auto' matches for this message. */
export function chosenSkills(skills: Skill[], message: string, modes: Record<string, unknown>): Skill[] {
  const on = skills.filter((s) => modes[s.id] === 'auto' || modes[s.id] === 'always');
  return matchSkills(on, message, on.filter((s) => modes[s.id] === 'always').map((s) => s.id));
}

/** How many characters of a skill reach the model. */
export const injectedSize = (skill: Skill) => Math.min(skill.body.length, MAX_INJECT_CHARS);

/** Text appended to one request's system prompt; never persisted. */
export function skillContext(skills: Skill[]): string {
  return skills.map((s) => `\n\n## Skill: ${s.name}\n${s.body.slice(0, MAX_INJECT_CHARS)}`).join('');
}
