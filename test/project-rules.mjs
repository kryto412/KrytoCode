// Project rule files: which are read, in what order, and what is kept out. Offline.
// Run: npx tsc -p tsconfig.electron.json && node test/project-rules.mjs
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readProjectRules } from '../dist-electron/electron/backend/rules.js';

const dir = mkdtempSync(path.join(tmpdir(), 'kc-rules-'));
const write = (rel, text) => {
  mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  writeFileSync(path.join(dir, rel), text);
};

assert.deepEqual(readProjectRules(dir), { files: [], text: '' }, 'no rules, nothing added');
assert.deepEqual(readProjectRules(path.join(dir, 'missing')), { files: [], text: '' }, 'missing folder is fine');

write('AGENTS.md', '﻿Use pnpm. AGENTS-BODY');
write('.cursorrules', 'CURSORRULES-BODY');
write('.cursor/rules/always.mdc', '---\ndescription: x\nalwaysApply: true\n---\nALWAYS-BODY');
write('.cursor/rules/globbed.mdc', '---\nglobs: src/**\nalwaysApply: false\n---\nGLOB-BODY');
write('.cursor/rules/nested/plain.md', 'PLAIN-BODY');
write('.cursor/rules/empty.mdc', '   ');
write('secret.txt', 'SECRET-BODY');
let symlinks = true;
try {
  symlinkSync(path.join(dir, 'AGENTS.md'), path.join(dir, 'CLAUDE.md'));
  const outside = mkdtempSync(path.join(tmpdir(), 'kc-outside-'));
  writeFileSync(path.join(outside, 'key'), 'OUTSIDE-BODY');
  mkdirSync(path.join(dir, '.claude'));
  symlinkSync(path.join(outside, 'key'), path.join(dir, '.claude', 'CLAUDE.md'));
} catch {
  symlinks = false; // Windows without developer mode
  write('CLAUDE.md', 'CLAUDE-BODY');
}

const rules = readProjectRules(dir);
const names = rules.files.map((f) => f.name);
assert.deepEqual(
  names,
  symlinks
    ? ['AGENTS.md', '.cursorrules', '.cursor/rules/always.mdc', '.cursor/rules/nested/plain.md']
    : ['AGENTS.md', 'CLAUDE.md', '.cursorrules', '.cursor/rules/always.mdc', '.cursor/rules/nested/plain.md'],
);
for (const body of ['AGENTS-BODY', 'CURSORRULES-BODY', 'ALWAYS-BODY', 'PLAIN-BODY']) assert.ok(rules.text.includes(body), body);
for (const body of ['GLOB-BODY', 'SECRET-BODY', 'OUTSIDE-BODY', 'alwaysApply', '﻿']) assert.ok(!rules.text.includes(body), `kept out: ${body}`);
assert.equal(rules.text.split('AGENTS-BODY').length, 2, 'a symlinked CLAUDE.md is not added twice');
assert.ok(rules.text.includes('<rules file="AGENTS.md">'));

// Long files are cut, and the total stays bounded.
write('AGENTS.md', 'a'.repeat(30_000));
write('.cursorrules', 'b'.repeat(30_000));
const big = readProjectRules(dir);
assert.equal(big.files[0].truncated, true);
assert.ok(big.text.length < 41_000, `total bounded, got ${big.text.length}`);
assert.ok(big.files.every((f) => f.chars <= 20_100));

console.log('project-rules: ok');
