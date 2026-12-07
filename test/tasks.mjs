// Background tasks: parallel runs in separate worktrees, the queue, approvals, diff, commit,
// merge, push and restart. Uses a scripted agent and a throwaway git repo; no model is called.
// Run after `tsc -p tsconfig.electron.json`: node test/tasks.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { compareUrl, TaskRunner } from '../dist-electron/electron/backend/tasks.js';

const root = mkdtempSync(path.join(tmpdir(), 'kc-tasks-'));
const repo = path.join(root, 'project');
const remote = path.join(root, 'remote.git');
const dataDir = path.join(root, 'data');
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
execFileSync('git', ['init', '-q', '-b', 'main', repo]);
execFileSync('git', ['init', '-q', '--bare', remote]);
git(repo, 'config', 'user.name', 'Test');
git(repo, 'config', 'user.email', 'test@example.com');
writeFileSync(path.join(repo, 'readme.md'), '# demo\n');
git(repo, 'add', '-A');
git(repo, 'commit', '-q', '-m', 'init');
git(repo, 'remote', 'add', 'origin', remote);
mkdirSync(dataDir);

const wait = async (check, label, ms = 5000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`Timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 10));
  }
};

// Each run writes a file named after the task, optionally asks to run a command, then waits for a release.
const releases = new Map();
const seen = [];
const run = async (request, ctx, onDelta) => {
  seen.push({ dir: ctx.workspaceDir, messages: request.messages, system: request.system });
  const name = request.messages[0].content.split(' ')[0];
  onDelta(`Working on ${name}. `);
  writeFileSync(path.join(ctx.workspaceDir, `${name}.txt`), `${name} ${request.messages.length}\n`);
  if (name.startsWith('cmd')) onDelta(`approved=${await ctx.approve({ tool: 'command', title: 'Run npm test', detail: 'npm test' })} `);
  await new Promise((resolve, reject) => {
    releases.set(name, resolve);
    ctx.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  });
  onDelta('Done.');
};

const updates = [];
const removed = [];
let runEnds = 0;
const runner = new TaskRunner({ dataDir, run, maxParallel: 2, throttleMs: 5, onUpdate: (t) => updates.push(t), onRemoved: (id) => removed.push(id), onRunEnd: () => runEnds++ });
const base = { workspaceDir: repo, provider: 'opencode', modelId: 'fake' };
const status = (id) => runner.list().find((t) => t.id === id)?.status;

// Three tasks, two slots: the third waits in the queue.
const a = await runner.create({ ...base, prompt: 'alpha change\nmore detail', system: 'Be brief.' });
const b = await runner.create({ ...base, prompt: 'cmdbeta change' });
const c = await runner.create({ ...base, prompt: 'gamma change', title: 'Gamma' });
assert.equal(a.title, 'alpha change');
assert.equal(c.title, 'Gamma');
assert.equal(a.baseBranch, 'main');
assert.ok(a.branch.startsWith('kryto/'));
assert.notEqual(a.worktreePath, b.worktreePath);
await wait(() => releases.has('alpha') && status(b.id) === 'waiting', 'two runs');
assert.equal(status(c.id), 'queued', 'third task waits for a free slot');
assert.ok(seen[0].system.includes('background agent') && seen[0].system.endsWith('Be brief.'));
assert.equal(seen[0].dir, a.worktreePath);
assert.ok(existsSync(path.join(a.worktreePath, 'alpha.txt')) && !existsSync(path.join(repo, 'alpha.txt')), 'edits stay in the worktree');

// The command waits on the board until the user answers.
const waiting = runner.list().find((t) => t.id === b.id);
assert.equal(waiting.approval.title, 'Run npm test');
runner.respond(b.id, 'wrong-id', true);
assert.equal(status(b.id), 'waiting');
runner.respond(b.id, waiting.approval.id, true);
await wait(() => releases.has('cmdbeta'), 'approval');
assert.equal(status(b.id), 'running');

// Finishing one run frees its slot for the queued task.
releases.get('alpha')();
await wait(() => status(a.id) === 'review', 'alpha review');
await wait(() => releases.has('gamma'), 'gamma start');
assert.match(runner.list().find((t) => t.id === a.id).log, /Working on alpha\. Done\./);
await assert.rejects(runner.merge(b.id), /Stop the task first/);

// Stopping a run marks it stopped.
runner.stop(c.id);
await wait(() => status(c.id) === 'stopped', 'gamma stop');

// Diff, follow-up, commit, merge.
const diff = await runner.diff(a.id);
assert.equal(diff.files, 1);
assert.match(diff.patch, /\+alpha 1/);
runner.followUp(a.id, 'also update it');
await wait(() => releases.has('alpha') && status(a.id) === 'running' && seen.length === 4, 'follow-up run');
assert.deepEqual(seen.at(-1).messages.map((m) => m.role), ['user', 'assistant', 'user']);
releases.get('alpha')();
await wait(() => status(a.id) === 'review', 'alpha review 2');
assert.match(readFileSync(path.join(a.worktreePath, 'alpha.txt'), 'utf8'), /alpha 3/);
const committed = await runner.commit(a.id);
assert.ok(committed.committed);
assert.equal(git(a.worktreePath, 'log', '-1', '--format=%s|%ae'), 'alpha change|test@example.com');
assert.deepEqual(await runner.commit(a.id), { committed: false, message: 'Nothing new to commit' });
const merged = await runner.merge(a.id);
assert.ok(merged.merged);
assert.equal(status(a.id), 'merged');
assert.ok(existsSync(path.join(repo, 'alpha.txt')), 'merged into main');
assert.throws(() => runner.followUp(a.id, 'more'), /already merged/);

// Push to the remote; a non-GitHub remote has no pull request page.
releases.get('cmdbeta')();
await wait(() => status(b.id) === 'review', 'beta review');
assert.match(runner.list().find((t) => t.id === b.id).log, /approved=true/);
const pushed = await runner.push(b.id);
assert.equal(pushed.url, null);
assert.equal(status(b.id), 'pushed');
assert.ok(git(remote, 'branch', '--list', b.branch).includes(b.branch));

assert.equal(compareUrl('git@github.com:kryto412/KrytoCode.git', 'main', 'kryto/fix-x'), 'https://github.com/kryto412/KrytoCode/compare/main...kryto/fix-x?expand=1');
assert.equal(compareUrl('https://github.com/kryto412/KrytoCode', null, 'kryto/a'), 'https://github.com/kryto412/KrytoCode/compare/kryto/a?expand=1');
assert.equal(compareUrl('https://gitlab.com/x/y.git', 'main', 'b'), null);

// A restart keeps the board; anything still running comes back stopped.
const d = await runner.create({ ...base, prompt: 'delta change' });
await wait(() => releases.has('delta'), 'delta start');
const reloaded = new TaskRunner({ dataDir, run, onUpdate() {}, onRemoved() {} });
assert.equal(reloaded.list().length, 4);
assert.equal(reloaded.list().find((t) => t.id === d.id).status, 'stopped');
assert.equal(reloaded.list().find((t) => t.id === a.id).status, 'merged');

// Removing a task removes its worktree.
runner.stop(d.id);
await wait(() => status(d.id) === 'stopped', 'delta stop');
await runner.remove(c.id);
assert.ok(!existsSync(c.worktreePath));
assert.deepEqual(removed, [c.id]);
assert.equal(runner.list().length, 3);
assert.ok(runEnds >= 5);
assert.ok(updates.length > 10);

await assert.rejects(runner.create({ ...base, workspaceDir: dataDir, prompt: 'x' }), /git repository/);
console.log('tasks: parallel worktrees, queue, approvals, diff, follow-up, commit, merge, push, restart and remove all pass');
