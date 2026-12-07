// Real costs from reported tokens, and "Always allow" for safe commands.
// Run after `tsc -p tsconfig.electron.json`: node test/cost-allow.mjs
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { commandPattern, matchesAllowed } from '../dist-electron/electron/backend/agent.js';
import { Config } from '../dist-electron/electron/backend/config.js';
import { Orchestrator } from '../dist-electron/electron/backend/orchestrator.js';
import { costOf, formatUsd, priceOf } from '../dist-electron/src/lib/pricing.js';

// Prices: specific ids win over shorter ones, vendor prefixes and dated suffixes still match.
assert.deepEqual(priceOf('claude-opus-5-5'), { input: 4, output: 20 });
assert.deepEqual(priceOf('claude-opus-4-1-20250805'), { input: 15, output: 75 });
assert.deepEqual(priceOf('anthropic/claude-sonnet-4-6'), { input: 3, output: 15 });
assert.deepEqual(priceOf('gpt-5-mini'), { input: 0.25, output: 2 });
assert.deepEqual(priceOf('gpt-5.4'), { input: 2.5, output: 15 });
assert.deepEqual(priceOf('models/gemini-2.5-flash'), { input: 0.3, output: 2.5 });
assert.deepEqual(priceOf('openai/gpt-oss-120b'), { input: 0.15, output: 0.6 });
assert.equal(priceOf('some-unknown-model'), null);
assert.equal(costOf('claude-opus-5-5', { input: 1_000_000, output: 100_000 }), 6);
// A cost the provider reported wins over the table.
assert.equal(costOf('anthropic/claude-opus-5-5', { input: 10, output: 10, cost: 0.0123 }), 0.0123);
assert.equal(costOf('mystery', { input: 10, output: 10 }), null);
assert.equal(formatUsd(0.0123), '$0.012');
assert.equal(formatUsd(0.00123), '$0.0012');
assert.equal(formatUsd(1.234), '$1.23');

// Command patterns: chaining, pipes, redirects and substitution are never remembered or auto-allowed.
assert.equal(commandPattern('  npm   test '), 'npm test');
for (const bad of ['npm test && rm -rf /', 'npm test; curl x', 'npm test | tee out', 'echo $(whoami)', 'npm test > log', 'echo `id`', 'echo %PATH%']) {
  assert.equal(commandPattern(bad), null, bad);
  assert.equal(matchesAllowed(['npm test', 'echo'], bad), false, bad);
}
assert.equal(matchesAllowed(['npm test'], 'npm test'), true);
assert.equal(matchesAllowed(['npm test'], 'npm test -- --grep x'), true);
assert.equal(matchesAllowed(['npm test'], 'npm testing'), false);
assert.equal(matchesAllowed(['npm test'], 'npm run build'), false);

// Saved per project, removable.
const dir = mkdtempSync(path.join(tmpdir(), 'kc-allow-'));
const config = new Config(dir, []);
const ws = path.join(dir, 'proj');
config.allowCommand(ws, 'npm test');
config.allowCommand(ws, 'npm test');
assert.deepEqual(config.allowedCommands(ws), ['npm test']);
assert.deepEqual(config.allowedCommands(path.join(dir, 'other')), []);
assert.deepEqual(new Config(dir, []).allowedCommands(ws), ['npm test'], 'survives a restart');
config.removeAllowedCommand(ws, 'npm test');
assert.deepEqual(config.allowedCommands(ws), []);

// Agent loop: an allowed command runs without asking, others ask and offer a pattern; usage adds up over rounds.
const script = [
  '<tool_call name="run_command">\n<command>\nnode -p "6*7"\n</command>\n</tool_call>',
  '<tool_call name="run_command">\n<command>\nnode -v\n</command>\n</tool_call>',
  'Done.',
];
let turn = 0;
const fakeComplete = async ({ onDelta }) => {
  const text = script[turn++];
  onDelta?.(text);
  return { text, usage: { input: 100, output: 10, cost: 0.001 } };
};
const orchestrator = new Orchestrator(
  { data: { baseUrls: {}, agents: {}, routing: {}, skills: { enabled: false, dirs: [], pinned: [] } } },
  { get: () => null, has: () => false },
  { exhausted: () => false, record() {} },
  { of: () => [], ollamaRunning: false },
  fakeComplete,
);
const asked = [];
const usage = { input: 0, output: 0 };
await orchestrator.agentChat(
  { provider: 'opencode', modelId: 'fake', system: 'test', messages: [{ role: 'user', content: 'go' }] },
  {
    workspaceDir: dir,
    permission: 'ask',
    commandAllowed: (command) => matchesAllowed(['node -v'], command),
    approve: async (req) => (asked.push(req), true),
    beforeWrite: () => {},
  },
  () => {},
  usage,
);
assert.equal(asked.length, 1, 'only the command that is not allowed asks');
assert.equal(asked[0].tool, 'command');
assert.equal(asked[0].pattern, 'node -p "6*7"');
assert.equal(usage.input, 300);
assert.equal(usage.output, 30);
assert.ok(Math.abs(usage.cost - 0.003) < 1e-9);

// Read-only mode still refuses an allowed command.
turn = 1;
const refused = [];
await orchestrator.agentChat(
  { provider: 'opencode', modelId: 'fake', system: 'test', messages: [{ role: 'user', content: 'go' }] },
  { workspaceDir: dir, permission: 'read', commandAllowed: () => true, approve: async () => true, beforeWrite: () => {} },
  (t) => refused.push(t),
);
assert.match(refused.join(''), /run_command · declined/);

console.log('cost-allow: ok');
