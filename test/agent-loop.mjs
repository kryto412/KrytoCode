// Deterministic test of the agent tool loop with a scripted model that streams in tiny chunks.
// Run after `tsc -p tsconfig.electron.json`: node test/agent-loop.mjs
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Orchestrator } from '../dist-electron/electron/backend/orchestrator.js';
import { NATIVE_TOOLS_PROMPT, parseToolCalls, runTool, TOOLS_PROMPT, ToolTagFilter } from '../dist-electron/electron/backend/agent.js';

const ws = mkdtempSync(path.join(tmpdir(), 'kc-agent-'));
writeFileSync(path.join(ws, 'hello.txt'), 'hello world\nsecond line\n');

const script = [
  'I will read it first.\n<tool_call name="read_file">\n<path>\nhello.txt\n</path>\n</tool_call>',
  'Now the edit.<tool_call name="edit_file">\n<path>\nhello.txt\n</path>\n<old>\nhello world\n</old>\n<new>\nhello $& KrytoCode\n</new>\n</tool_call>',
  '<tool_call name="run_command">\n<command>\nnode -e "console.log(6*7)"\n</command>\n</tool_call>',
  '<tool_call name="write_file">\n<path>\n../escape.txt\n</path>\n<content>\nx\n</content>\n</tool_call>',
  'Done: changed hello.txt and checked the command output.',
];
const seenPrompts = [];
const seenSystems = [];
let turn = 0;
const fakeComplete = async ({ prompt, system, onDelta }) => {
  seenPrompts.push(prompt);
  seenSystems.push(system);
  const text = script[turn++];
  for (let i = 0; i < text.length; i += 3) onDelta?.(text.slice(i, i + 3));
  return { text, usage: { input: 1, output: 1 } };
};
const orchestrator = new Orchestrator(
  { data: { baseUrls: {}, agents: {}, routing: {}, skills: { enabled: false, dirs: [], pinned: [] } } },
  { get: () => null, has: () => false },
  { exhausted: () => false, record() {} },
  { of: () => [], ollamaRunning: false },
  fakeComplete,
);

let streamed = '';
const approvals = [];
const tracked = [];
await orchestrator.agentChat(
  { provider: 'opencode', modelId: 'fake', system: 'test', messages: [{ role: 'user', content: 'Change hello to KrytoCode' }] },
  {
    workspaceDir: ws,
    permission: 'ask',
    approve: async (req) => (approvals.push(req.title), true),
    beforeWrite: (rel) => tracked.push(rel),
  },
  (t) => (streamed += t),
);

assert.equal(readFileSync(path.join(ws, 'hello.txt'), 'utf8'), 'hello $& KrytoCode\nsecond line\n'); // `$&` stays literal
assert.ok(!streamed.includes('<tool_call'), 'raw tool_call tags must not reach the chat');
assert.match(streamed, /I will read it first\./);
assert.match(streamed, /<tool>read_file hello\.txt:1-3<\/tool>/);
assert.match(streamed, /<tool>edit_file hello\.txt<\/tool>/);
assert.match(streamed, /<tool>run_command node -e .* exit code 0<\/tool>/);
assert.match(streamed, /<tool>write_file failed: Path is outside the project/);
assert.match(streamed, /Done: changed hello\.txt/);
assert.deepEqual(approvals, ['Edit hello.txt', 'Run a command']);
assert.deepEqual(tracked, ['hello.txt']);
assert.match(seenPrompts[1], /1\thello world/);
assert.match(seenPrompts[3], /42/);
assert.equal(turn, script.length);

// Small models guess paths, or copy one from the instructions, unless they are told which files exist.
assert.match(seenSystems[0], /Files in this project:\n[\s\S]*^hello\.txt$/m, 'the real files are listed');
assert.doesNotMatch(seenSystems[0], /App\.tsx/, 'no made-up path to copy');
assert.match(seenSystems[0], /Never ask the user for a file or a path/);
for (const rules of [TOOLS_PROMPT, NATIVE_TOOLS_PROMPT]) assert.match(rules, /Say that tests pass only if you ran them/);
{
  const big = mkdtempSync(path.join(tmpdir(), 'kc-agent-big-'));
  for (let i = 0; i < 300; i++) writeFileSync(path.join(big, `a-file-with-a-long-name-${String(i).padStart(3, '0')}.txt`), '');
  const kept = script.splice(0, script.length, 'ok');
  turn = 0;
  await orchestrator.agentChat(
    { provider: 'opencode', modelId: 'fake', system: 't', messages: [{ role: 'user', content: 'x' }] },
    { workspaceDir: big, permission: 'read', approve: async () => false, beforeWrite: () => {} },
    () => {},
  );
  const list = seenSystems.at(-1).split('Files in this project:')[1];
  assert.ok(list.length < 4200, 'a big project does not fill a small context');
  assert.match(list, /and more; use list_files/);
  script.splice(0, script.length, ...kept);
}

// Read-only refuses writes without asking.
writeFileSync(path.join(ws, 'b.txt'), 'b\n');
turn = 0;
script.splice(0, script.length, '<tool_call name="write_file">\n<path>\nb.txt\n</path>\n<content>\nchanged\n</content>\n</tool_call>', 'ok');
const asked = [];
await orchestrator.agentChat(
  { provider: 'opencode', modelId: 'fake', system: 't', messages: [{ role: 'user', content: 'x' }] },
  { workspaceDir: ws, permission: 'read', approve: async (r) => (asked.push(r), true), beforeWrite: () => {} },
  () => {},
);
assert.equal(readFileSync(path.join(ws, 'b.txt'), 'utf8'), 'b\n');
assert.equal(asked.length, 0);

assert.equal(parseToolCalls('no tools here').length, 0);

// Small models often write the tool's own name as the tag. That must run, and must not show up in the chat.
const bare = 'Reading both.\n<read_file>\n<path>cart.mjs</path>\n</tool_call>\n<read_file>\n<path>cart.test.mjs</path>\n</read_file>\nAnd then?';
assert.deepEqual(parseToolCalls(bare), [
  { name: 'read_file', args: { path: 'cart.mjs' } },
  { name: 'read_file', args: { path: 'cart.test.mjs' } },
]);
for (const size of [1, 3, 500]) {
  let shown = '';
  const filter = new ToolTagFilter((t) => (shown += t));
  for (let i = 0; i < bare.length; i += size) filter.push(bare.slice(i, i + size));
  filter.flush();
  assert.equal(shown.replace(/\n+/g, ' '), 'Reading both. And then?');
}
{
  let shown = '';
  const filter = new ToolTagFilter((t) => (shown += t));
  filter.push('The <read_file> tool is only named here, <search> too.');
  filter.flush();
  assert.equal(shown, 'The <read_file> tool is only named here, <search> too.', 'a tag that never closes is text');
  assert.equal(parseToolCalls('<search><pattern>x</pattern></search>').length, 0, 'search is also an HTML element');
}
// The permission card shows what really changes, not everything the model quoted.
{
  const dir = mkdtempSync(path.join(tmpdir(), 'kc-agent-card-'));
  const before = Array.from({ length: 24 }, (_, i) => `line ${i + 1}`).join('\r\n');
  writeFileSync(path.join(dir, 'a.txt'), before);
  const ask = async (name, args) => {
    let detail;
    await runTool({ name, args }, { workspaceDir: dir, permission: 'ask', approve: async (r) => ((detail = r.detail), false), beforeWrite: () => {} });
    return detail.split('\n');
  };
  const whole = before.replaceAll('\r\n', '\n');
  const wanted = ['  line 7', '  line 8', '  line 9', '- line 10', '+ line ten', '  line 11', '  line 12', '  line 13'];
  assert.deepEqual(await ask('edit_file', { path: 'a.txt', old: whole, new: whole.replace('line 10', 'line ten') }), wanted);
  assert.deepEqual(await ask('write_file', { path: 'a.txt', content: whole.replace('line 10', 'line ten') }), wanted);
  const apart = await ask('write_file', { path: 'a.txt', content: whole.replace('line 2\n', 'two\n').replace('line 20', 'twenty') });
  assert.equal(apart.filter((l) => l === '  ⋯').length, 1, 'a gap is marked');
  assert.equal(apart.filter((l) => /^[-+] /.test(l)).length, 4);
  assert.deepEqual(await ask('write_file', { path: 'new.txt', content: 'one\ntwo' }), ['one', 'two'], 'a new file is shown whole');
}


// A link inside the project must not reach files outside it, and .git is off limits in any letter case.
const outside = mkdtempSync(path.join(tmpdir(), 'kc-outside-'));
writeFileSync(path.join(outside, 'secret.txt'), 'secret\n');
let linked = true;
try {
  symlinkSync(outside, path.join(ws, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
} catch {
  linked = false; // Windows without the right to create links
}
const editCtx = { workspaceDir: ws, permission: 'edit', approve: async () => true, beforeWrite: () => {} };
const tool = (name, args) => runTool({ name, args }, editCtx);
if (linked) {
  await assert.rejects(tool('read_file', { path: 'linked/secret.txt' }), /outside the project/);
  await assert.rejects(tool('write_file', { path: 'linked/new.txt', content: 'x' }), /outside the project/);
  await assert.rejects(tool('write_file', { path: 'linked/deeper/new.txt', content: 'x' }), /outside the project/);
  assert.ok(!existsSync(path.join(outside, 'new.txt')));
}
mkdirSync(path.join(ws, '.git'), { recursive: true });
await assert.rejects(tool('write_file', { path: '.GIT/hooks/pre-commit', content: 'x' }), /\.git folder is off limits/);
await assert.rejects(tool('read_file', { path: '.git/config' }), /\.git folder is off limits/);
// Ordinary files, including new folders, still work.
assert.match((await tool('write_file', { path: 'src/new/file.txt', content: 'ok' })).result, /Created src\/new\/file\.txt/);
console.log('agent loop: all assertions passed');
console.log('--- streamed transcript ---\n' + streamed);
