// Deterministic test of the agent tool loop with a scripted model that streams in tiny chunks.
// Run after `tsc -p tsconfig.electron.json`: node test/agent-loop.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Orchestrator } from '../dist-electron/electron/backend/orchestrator.js';
import { parseToolCalls } from '../dist-electron/electron/backend/agent.js';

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
let turn = 0;
const fakeComplete = async ({ prompt, onDelta }) => {
  seenPrompts.push(prompt);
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
console.log('agent loop: all assertions passed');
console.log('--- streamed transcript ---\n' + streamed);
