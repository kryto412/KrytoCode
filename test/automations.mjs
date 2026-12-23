// Automations: when they run, missed runs, failing checks, busy folders, and AI tasks that wait
// for review. The clock is set by hand; checks are real commands and tasks use a throwaway repo.
// Run after `tsc -p tsconfig.electron.json`: node test/automations.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Automations, nextRun } from '../dist-electron/electron/backend/automations.js';
import { TaskRunner } from '../dist-electron/electron/backend/tasks.js';
import { runCheck } from '../dist-electron/electron/backend/verify.js';
import { scheduleText, whenText } from '../src/lib/schedule.ts';

const HOUR = 3_600_000;
const at = (...parts) => new Date(...parts).getTime();
const until = async (check, label, ms = 8000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`Timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 15));
  }
};

// --- When the next run is. 23 December 2026 is a Wednesday. ---
const wed10 = at(2026, 11, 23, 10, 0);
assert.equal(nextRun({ every: 'hours', hours: 4 }, wed10), wed10 + 4 * HOUR);
assert.equal(nextRun({ every: 'day', time: '18:30' }, wed10), at(2026, 11, 23, 18, 30));
assert.equal(nextRun({ every: 'day', time: '09:00' }, wed10), at(2026, 11, 24, 9, 0));
assert.equal(nextRun({ every: 'day', time: '10:00' }, wed10), at(2026, 11, 24, 10, 0), 'a run at its own time does not repeat');
assert.equal(nextRun({ every: 'weekdays', time: '09:00' }, at(2026, 11, 25, 10, 0)), at(2026, 11, 28, 9, 0), 'Friday goes to Monday');
assert.equal(nextRun({ every: 'week', day: 3, time: '09:00' }, wed10), at(2026, 11, 30, 9, 0), 'the same weekday, already past');
assert.equal(nextRun({ every: 'week', day: 5, time: '09:00' }, wed10), at(2026, 11, 25, 9, 0));

assert.equal(scheduleText({ every: 'hours', hours: 1 }), 'Every hour');
assert.equal(scheduleText({ every: 'hours', hours: 4 }), 'Every 4 hours');
assert.equal(scheduleText({ every: 'weekdays', time: '09:00' }), 'Weekdays at 09:00');
assert.equal(scheduleText({ every: 'week', day: 5, time: '09:00' }), 'Fridays at 09:00');
assert.equal(whenText(at(2026, 11, 23, 18, 5), wed10), 'today at 18:05');
assert.equal(whenText(at(2026, 11, 24, 9, 0), wed10), 'tomorrow at 09:00');
assert.equal(whenText(at(2026, 11, 22, 9, 0), wed10), 'yesterday at 09:00');
assert.equal(whenText(at(2026, 11, 30, 9, 0), wed10), '30 December at 09:00');

// --- A project whose check passes or fails depending on a file. ---
const root = mkdtempSync(path.join(tmpdir(), "kc automation's "));
const repo = path.join(root, 'project');
const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
execFileSync('git', ['init', '-q', '-b', 'main', repo]);
git('config', 'user.name', 'Test');
git('config', 'user.email', 'test@example.com');
writeFileSync(path.join(repo, 'check.js'), `
const fs = require('fs');
fs.appendFileSync('runs.log', 'x');
if (fs.existsSync('slow')) setTimeout(() => {}, 60000);
else if (fs.existsSync('broken')) { console.error('Error: the total is wrong'); process.exit(1); }
`);
writeFileSync(path.join(repo, '.gitignore'), 'runs.log\nslow\nbroken\n');
git('add', '-A');
git('commit', '-q', '-m', 'init');
const runs = () => (existsSync(path.join(repo, 'runs.log')) ? readFileSync(path.join(repo, 'runs.log'), 'utf8').length : 0);
const mark = (name, on) => (on ? writeFileSync(path.join(repo, name), '') : execFileSync('node', ['-e', `require('fs').rmSync(${JSON.stringify(path.join(repo, name))},{force:true})`]));

let clock = wed10;
let busy = false;
let changes = 0;
const seen = [];
const releases = [];
const makeTasks = (dataDir) =>
  new TaskRunner({
    dataDir,
    throttleMs: 5,
    onUpdate() {},
    onRemoved() {},
    run: async (request, ctx, onDelta) => {
      seen.push({ model: `${request.provider}/${request.modelId}`, dir: ctx.workspaceDir });
      if (request.messages[0].content.startsWith('edit')) writeFileSync(path.join(ctx.workspaceDir, 'made.txt'), `${seen.length}\n`);
      if (request.messages[0].content.startsWith('slow')) await new Promise((r) => releases.push(r));
      onDelta('Report.');
    },
  });
const open = (name) => {
  const dataDir = path.join(root, name);
  mkdirSync(dataDir, { recursive: true });
  const tasks = makeTasks(dataDir);
  return { dataDir, tasks, auto: new Automations({ dataDir, tasks, now: () => clock, busy: () => busy, check: (dir, command, signal) => runCheck(dir, command, 30_000, signal), onChange: () => changes++ }) };
};
const only = (auto) => auto.list()[0];
const daily = { every: 'day', time: '18:00' };
const check = { kind: 'check', workspaceDir: repo, command: 'node check.js', schedule: daily };

// --- Bad input is refused with a reason. ---
{
  const { auto } = open('bad');
  await assert.rejects(auto.save({ ...check, command: '  ' }), /check command/i);
  await assert.rejects(auto.save({ ...check, schedule: { every: 'day', time: '25:00' } }), /time/i);
  await assert.rejects(auto.save({ ...check, schedule: { every: 'hours', hours: 0 } }), /hours/i);
  await assert.rejects(auto.save({ ...check, schedule: { every: 'week', day: 9, time: '09:00' } }), /day/i);
  await assert.rejects(auto.save({ ...check, workspaceDir: path.join(root, 'nowhere') }), /folder/i);
  const plain = path.join(root, 'plain');
  mkdirSync(plain);
  await assert.rejects(auto.save({ kind: 'task', workspaceDir: plain, prompt: 'x', provider: 'lmstudio', modelId: 'q', schedule: daily }), /git/i);
  assert.equal(auto.list().length, 0);
}

// --- A check runs when due, once however long the app was closed, and survives a restart. ---
{
  let { auto, dataDir } = open('checks');
  await auto.save(check);
  assert.equal(only(auto).nextRun, at(2026, 11, 23, 18, 0));
  await auto.tick();
  assert.equal(runs(), 0, 'not due yet');
  clock = at(2026, 11, 26, 20, 0); // three runs missed
  ({ auto } = open('checks'));
  assert.equal(auto.list().length, 1, 'kept on disk');
  await auto.tick();
  await auto.tick();
  assert.equal(runs(), 1, 'one run for three missed ones');
  assert.equal(only(auto).last.status, 'passed');
  assert.equal(only(auto).nextRun, at(2026, 11, 27, 18, 0));
  assert.ok(changes > 0);

  // A failure keeps its reason. A daily check tells every time; an hourly one only when it starts failing.
  mark('broken', true);
  clock = only(auto).nextRun;
  await auto.tick();
  assert.equal(only(auto).last.status, 'failed');
  assert.match(only(auto).last.errors.join('\n'), /the total is wrong/);
  assert.equal(only(auto).last.tell, true);
  clock = only(auto).nextRun;
  await auto.tick();
  assert.equal(only(auto).last.tell, true);
  await auto.save({ ...check, id: only(auto).id, schedule: { every: 'hours', hours: 1 } });
  assert.equal(auto.list().length, 1, 'an edit does not add a second one');
  assert.equal(only(auto).nextRun, clock + HOUR);
  clock += HOUR;
  await auto.tick();
  assert.equal(only(auto).last.tell, false, 'still failing: no second notification each hour');
  mark('broken', false);
  clock += HOUR;
  await auto.tick();
  mark('broken', true);
  clock += HOUR;
  await auto.tick();
  assert.equal(only(auto).last.tell, true, 'failing again after a pass');
  await auto.runNow(only(auto).id);
  assert.equal(only(auto).last.tell, false, 'the user is already looking');
  mark('broken', false);

  // Off means off, and turning it on does not catch up.
  const id = only(auto).id;
  auto.setOn(id, false);
  const before = runs();
  clock += 50 * HOUR;
  await auto.tick();
  assert.equal(runs(), before);
  auto.setOn(id, true);
  await auto.tick();
  assert.equal(runs(), before);
  assert.equal(only(auto).nextRun, clock + HOUR);

  // It waits while the AI works in the folder, then runs.
  clock += HOUR;
  busy = true;
  await auto.tick();
  assert.equal(runs(), before);
  await assert.rejects(auto.runNow(id), /working in this project/i);
  busy = false;
  await auto.tick();
  assert.equal(runs(), before + 1);

  // Stop ends the command and keeps the last result.
  mark('slow', true);
  const stopped = auto.runNow(id);
  await until(() => runs() === before + 2, 'the slow check');
  assert.equal(only(auto).running, true);
  auto.stop(id);
  await stopped;
  assert.equal(only(auto).running, false);
  assert.equal(only(auto).last.status, 'passed');

  // Closing the app in the middle of a check runs it again next time.
  const cut = auto.runNow(id);
  await until(() => runs() === before + 3, 'the check that is cut off');
  auto.dispose();
  await cut;
  mark('slow', false);
  ({ auto } = open('checks'));
  await auto.tick();
  assert.equal(runs(), before + 4);

  // A PC clock that was far ahead must not push the next run years away.
  const file = path.join(dataDir, 'automations.json');
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  saved.automations[0].nextRun = at(2031, 0, 1);
  writeFileSync(file, JSON.stringify(saved));
  ({ auto } = open('checks'));
  await auto.tick();
  assert.equal(only(auto).nextRun, clock + HOUR);

  // Deleting while it runs leaves nothing behind.
  mark('slow', true);
  const gone = auto.runNow(id);
  await until(() => only(auto).running, 'a running check');
  auto.remove(id);
  await gone;
  mark('slow', false);
  assert.equal(auto.list().length, 0);
  writeFileSync(file, '{ damaged');
  assert.equal(open('checks').auto.list().length, 0, 'a damaged file does not stop the app');
}

// --- AI tasks: their own model, a separate copy, and no pile of unread results. ---
{
  clock = wed10;
  const { auto, tasks } = open('tasks');
  const task = { kind: 'task', workspaceDir: repo, provider: 'lmstudio', modelId: 'qwen', schedule: daily };
  const edit = await auto.save({ ...task, prompt: 'edit the page' });
  const due = async () => {
    clock = Math.max(...auto.list().map((a) => a.nextRun));
    await auto.tick();
  };
  const settled = () => until(() => tasks.list().every((t) => !['queued', 'running'].includes(t.status)), 'tasks to finish');
  await due();
  await settled();
  assert.deepEqual(seen.map((s) => s.model), ['lmstudio/qwen']);
  assert.ok(!existsSync(path.join(repo, 'made.txt')), 'the project is not touched');
  const first = only(auto).last.taskId;
  assert.equal(tasks.list()[0].id, first);
  assert.equal(tasks.list()[0].autoApprove, false, 'commands still ask');

  await due();
  assert.equal(seen.length, 1, 'waits while a change is unreviewed');
  assert.match(only(auto).skipped.reason, /review/i);
  assert.ok(only(auto).nextRun > clock);
  await assert.rejects(auto.runNow(edit.id), /review/i);

  await tasks.merge(first);
  await due();
  await settled();
  assert.equal(seen.length, 2, 'runs again after the review');
  assert.equal(only(auto).skipped, undefined);
  auto.remove(edit.id);
  assert.equal(tasks.list().length, 2, 'deleting an automation keeps its results');

  // A run that changed nothing is only a report, so the next report replaces it.
  await auto.save({ ...task, prompt: 'look for problems' });
  await due();
  await settled();
  const report = only(auto).last.taskId;
  await due();
  await settled();
  assert.notEqual(only(auto).last.taskId, report);
  assert.ok(!tasks.list().some((t) => t.id === report));

  // One automation's AI at a time: the second waits its turn and is not lost.
  auto.remove(only(auto).id);
  await auto.save({ ...task, prompt: 'slow one' });
  await auto.save({ ...task, prompt: 'slow two' });
  const count = seen.length;
  await due();
  await until(() => releases.length === 1, 'the first to start');
  await auto.tick();
  assert.equal(seen.length, count + 1);
  releases.shift()();
  await settled();
  await auto.tick();
  await until(() => releases.length === 1, 'the second to start');
  releases.shift()();
  await settled();
  assert.equal(seen.length, count + 2);
  auto.dispose();
  tasks.dispose();
}

console.log('automations: schedules, missed runs, failures, busy folders, stop, restart and AI tasks all behave');
process.exit(0);
