// The basics an edit depends on: exact edits, a Stop that stops, attachments with content, compaction that keeps everything.
// Run after `tsc -p tsconfig.electron.json`: node test/basics.mjs
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runTool } from '../dist-electron/electron/backend/agent.js';
import { runCheck } from '../dist-electron/electron/backend/verify.js';

const failures = [];
const test = async (name, fn) => {
  try {
    await fn();
    console.log(`ok    ${name}`);
  } catch (error) {
    failures.push(name);
    console.log(`FAIL  ${name}\n      ${String(error?.message ?? error).split('\n').slice(0, 6).join('\n      ')}`);
  }
};
const ws = mkdtempSync(path.join(tmpdir(), 'kc-basics-'));
const ctx = (extra = {}) => ({ workspaceDir: ws, permission: 'edit', approve: async () => true, beforeWrite() {}, ...extra });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** A command that writes its process id, then stays alive for 8 seconds. */
const longCommand = (file) => {
  const script = path.join(ws, `${file}.cjs`);
  writeFileSync(script, `require('fs').writeFileSync(${JSON.stringify(path.join(ws, file))}, String(process.pid)); setTimeout(() => {}, 8000);`);
  return `node ${file}.cjs`;
};
const alive = (file) => {
  try {
    process.kill(Number(readFileSync(path.join(ws, file), 'utf8')), 0);
    return true;
  } catch {
    return false;
  }
};

await Promise.all([
  test('edit_file writes "$" sequences exactly as given', async () => {
    writeFileSync(path.join(ws, 'price.js'), 'before\nOLD\nafter\n');
    const wanted = "s.replace(/x/, '$&'); const cost = '$$5'; const a = '$1'; const b = \"$`$'\";";
    await runTool({ name: 'edit_file', args: { path: 'price.js', old: 'OLD', new: wanted } }, ctx());
    assert.equal(readFileSync(path.join(ws, 'price.js'), 'utf8'), `before\n${wanted}\nafter\n`);
  }),

  test('Stop ends a running command and everything it started', async () => {
    const stop = new AbortController();
    const running = runTool({ name: 'run_command', args: { command: longCommand('stop.pid') } }, ctx({ signal: stop.signal }));
    for (let i = 0; i < 60 && !existsSync(path.join(ws, 'stop.pid')); i++) await sleep(50);
    const asked = Date.now();
    stop.abort();
    await running;
    assert.ok(Date.now() - asked < 3000, `took ${Date.now() - asked} ms to stop`);
    assert.equal(alive('stop.pid'), false, 'the started program is still running');
  }),

  test('a command is not started after Stop', async () => {
    const stop = new AbortController();
    stop.abort();
    await runTool({ name: 'run_command', args: { command: longCommand('never.pid') } }, ctx({ signal: stop.signal }));
    assert.equal(existsSync(path.join(ws, 'never.pid')), false);
  }),

  test('a project check that runs too long is ended at its limit', async () => {
    const started = Date.now();
    const result = await runCheck(ws, longCommand('check.pid'), 1500);
    assert.ok(Date.now() - started < 5000, `took ${Date.now() - started} ms`);
    assert.equal(result.ok, false);
    assert.match(result.errors.join('\n'), /took longer than/i);
    assert.equal(alive('check.pid'), false, 'the check is still running');
  }),

  test('attached files are read, and their text goes to the model', async () => {
    const { readAttachments, withAttachments } = await import('../src/lib/attachments.ts');
    const { attachments, problems } = await readAttachments([new File(['line one\nline two'], 'notes.txt')]);
    assert.deepEqual(problems, []);
    const sent = withAttachments('Summarise this', attachments);
    assert.match(sent, /^Summarise this/);
    assert.match(sent, /notes\.txt/);
    assert.match(sent, /line one\nline two/);
    assert.equal(withAttachments('Plain', undefined), 'Plain');
  }),

  test('files that are not text are refused with a reason', async () => {
    const { readAttachments } = await import('../src/lib/attachments.ts');
    const { attachments, problems } = await readAttachments([new File([new Uint8Array([137, 80, 78, 71, 0, 1, 2])], 'photo.png')]);
    assert.deepEqual(attachments, []);
    assert.match(problems[0], /photo\.png/);
  }),

  test('a huge file is cut to fit and says so', async () => {
    const { readAttachments, withAttachments, MAX_ATTACHED_CHARS } = await import('../src/lib/attachments.ts');
    const { attachments, problems } = await readAttachments([new File(['a'.repeat(900_000)], 'big.log'), new File(['b'.repeat(900_000)], 'big2.log')]);
    assert.ok(withAttachments('x', attachments).length < 200_000, 'fits the message limit');
    assert.ok(attachments.reduce((n, a) => n + a.text.length, 0) <= MAX_ATTACHED_CHARS + 200);
    assert.match(problems.join('\n'), /big\.log/);
  }),

  test('a folder brings its text files but not installed packages', async () => {
    const { readAttachments } = await import('../src/lib/attachments.ts');
    const inFolder = (text, rel) => Object.defineProperty(new File([text], rel.split('/').pop()), 'webkitRelativePath', { value: rel });
    const { attachments } = await readAttachments([inFolder('a', 'app/src/a.js'), inFolder('dep', 'app/node_modules/x/index.js'), inFolder('g', 'app/.git/config')]);
    assert.deepEqual(attachments.map((a) => a.name), ['app/src/a.js']);
  }),

  test('compaction covers every word of the older turns', async () => {
    const { transcriptParts } = await import('../src/lib/compact.ts');
    const words = Array.from({ length: 9000 }, (_, i) => `w${i}`);
    const messages = [{ id: 1, from: 'user', text: words.slice(0, 200).join(' ') }, { id: 2, from: 'agent', text: words.slice(200, 8000).join(' ') }, { id: 3, from: 'user', text: words.slice(8000).join(' ') }];
    const parts = transcriptParts(messages, 16_000);
    assert.ok(parts.length > 1);
    assert.ok(parts.every((p) => p.length <= 16_000));
    const seen = new Set(parts.join(' ').split(/\s+/));
    assert.deepEqual(words.filter((w) => !seen.has(w)), []);
  }),
]);

console.log(failures.length ? `basics: ${failures.length} failed` : 'basics: ok');
process.exit(failures.length ? 1 : 0);
