// LM Studio detection, fallback order and thinking-model safety. Offline.
// Run after `tsc -p tsconfig.electron.json`: node test/local-failover.mjs
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { findLmStudio, listModels, streamChat } from '../dist-electron/src/lib/llm.js';
import { Orchestrator } from '../dist-electron/electron/backend/orchestrator.js';
import { fallbackOrder, identityLine, modelFamily, shouldFailover } from '../src/lib/failover.ts';
import { connectedModels, modelRef } from '../dist-electron/electron/backend/opencode.js';
import { isFreeModel } from '../dist-electron/electron/backend/models.js';

// Only port 1235 answers, as on the machine where the bug was found.
const fetcher = async (url) => {
  if (url !== 'http://127.0.0.1:1235/api/v0/models') throw new Error('offline');
  return new Response(JSON.stringify({ data: [{ id: 'qwen/qwen3.5-9b', type: 'vlm' }, { id: 'nomic', type: 'embeddings' }] }));
};
const found = await findLmStudio(fetcher);
assert.equal(found.baseUrl, 'http://127.0.0.1:1235/v1');
assert.deepEqual(found.models.map((m) => [m.id, m.provider, m.local, m.free]), [['qwen/qwen3.5-9b', 'lmstudio', true, true]]);
assert.equal((await listModels({ provider: 'lmstudio', fetch: fetcher })).length, 1);
await assert.rejects(findLmStudio(async () => { throw new Error('offline'); }), /Cannot reach LM Studio/);

for (const msg of [
  'All OpenCode free models are unavailable right now. Last error: OpenCode: Free usage limit reached.',
  'OpenRouter returned HTTP 429. Rate limit reached',
  'OpenRouter returned HTTP 404. No endpoints found',
  'Cannot reach LM Studio. Check that it is running and that you are online.',
  'The operation was aborted due to timeout',
  'LM Studio returned an empty reply. Try again or pick another model.',
]) assert.ok(shouldFailover(msg), msg);
assert.ok(!shouldFailover('Monthly budget for anthropic is used up'));

const m = (provider, modelId, tier = 'free') => ({ id: `${provider}:${modelId}`, provider, modelId, tier });
const all = [m('opencode', 'a'), m('opencode', 'b'), m('opencode', 'c'), m('openrouter', 'openrouter/free'), m('anthropic', 'x', 'paid'), m('lmstudio', 'qwen', 'local')];
assert.deepEqual(fallbackOrder(all, { provider: 'opencode', modelId: 'a' }).map((x) => x.id), ['lmstudio:qwen', 'openrouter:openrouter/free']);
assert.deepEqual(fallbackOrder(all, { provider: 'lmstudio', modelId: 'qwen' }).map((x) => x.id), ['openrouter:openrouter/free', 'opencode:a']);

// The same model on another provider is tried before a different model.
assert.equal(modelFamily('DeepSeek-V4.1-Flash-1017'), 'deepseek-v4.1-flash');
assert.equal(modelFamily('deepseek/deepseek-v4.1-flash-1017:free'), 'deepseek-v4.1-flash');
assert.equal(modelFamily('deepseek-v4.1-flash-free'), 'deepseek-v4.1-flash');
const ds = [m('ovh', 'DeepSeek-V4.1-Flash-1017'), m('lmstudio', 'qwen', 'local'), m('groq', 'llama-3.3-70b'), m('openrouter', 'deepseek/deepseek-v4.1-flash-1017:free'), m('opencode', 'deepseek-v4.1-flash-free'), m('kilo', 'deepseek/deepseek-v4.1-flash-1017')];
const order = fallbackOrder(ds, { provider: 'ovh', modelId: 'DeepSeek-V4.1-Flash-1017' }).map((x) => x.id);
assert.deepEqual(order.slice(0, 3).sort(), ['kilo:deepseek/deepseek-v4.1-flash-1017', 'opencode:deepseek-v4.1-flash-free', 'openrouter:deepseek/deepseek-v4.1-flash-1017:free']);
assert.ok(!order.slice(0, 3).includes('lmstudio:qwen') && !order.includes('ovh:DeepSeek-V4.1-Flash-1017'));

assert.match(identityLine('Right Model'), /The model answering is Right Model./);

// Local models do not think unless an effort level asks for it.
const sent = [];
const sse = async (_url, init) => (sent.push(JSON.parse(init.body)), new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\n'));
for (const effort of [undefined, 'auto', 'high', 'deep']) await streamChat({ provider: 'lmstudio', modelId: 'q', system: 's', messages: [{ role: 'user', content: 'x' }], effort, fetch: sse });
assert.deepEqual(sent.map((b) => b.reasoning_effort), ['none', 'none', 'high', 'high']);

// Accounts connected inside OpenCode: only signed-in providers, and a separate fallback source.
const listed = [
  { id: 'gemini-3.6-flash', providerID: 'google', type: 'chat' },
  { id: 'gemini-3.5-flash-lite', providerID: 'google', type: 'chat' },
  { id: 'gemini-flash-latest', providerID: 'google', type: 'chat' },
  { id: 'gemini-flash-lite-latest', providerID: 'google', type: 'chat' },
  { id: 'deep-research-max', providerID: 'google', type: 'chat' },
  { id: 'claude-opus-5-5', providerID: 'anthropic' },
  { id: 'qwen/qwen3.5-9b', providerID: 'lmstudio' },
];
const connected = connectedModels(listed, [{ integrationID: 'google', active: true }, { integrationID: 'lmstudio', active: true }]);
assert.deepEqual(connected.map((x) => [x.id, x.free]), [
  ['google/gemini-flash-lite-latest', true],
  ['google/gemini-flash-latest', true],
  ['google/gemini-3.5-flash-lite', true],
  ['google/gemini-3.6-flash', true],
]);
// A model resting after failures goes last instead of being hidden by a fixed list.
const resting = connectedModels(listed, [{ integrationID: 'google', active: true }], (id) => id === 'google/gemini-flash-lite-latest');
assert.equal(resting.at(-1).id, 'google/gemini-flash-lite-latest');
assert.deepEqual(modelRef('google/gemini-flash-latest'), { providerID: 'google', id: 'gemini-flash-latest' });
assert.deepEqual(modelRef('big-pickle'), { providerID: 'opencode', id: 'big-pickle' });
assert.ok(isFreeModel('opencode', 'google/x') && isFreeModel('opencode', 'big-pickle') && !isFreeModel('opencode', 'anthropic/x'));
const mixed = [m('opencode', 'google/gemini-flash-latest'), m('opencode', 'big-pickle'), m('lmstudio', 'qwen', 'local'), m('openrouter', 'openrouter/free')];
assert.deepEqual(fallbackOrder(mixed, { provider: 'openrouter', modelId: 'openrouter/free' }).map((x) => x.modelId), ['qwen', 'google/gemini-flash-latest', 'big-pickle']);
assert.deepEqual(fallbackOrder(mixed, { provider: 'opencode', modelId: 'big-pickle' }).map((x) => x.modelId), ['qwen', 'google/gemini-flash-latest', 'openrouter/free']);
assert.ok(shouldFailover('No API key saved for OpenRouter. Add one in Settings, then Models.'));

// A tool call drafted inside <think> must never run, and reasoning is not sent back.
const ws = mkdtempSync(path.join(tmpdir(), 'kc-think-'));
writeFileSync(path.join(ws, 'a.txt'), 'a\n');
const write = (file) => `<tool_call name="write_file">\n<path>\n${file}\n</path>\n<content>\nx\n</content>\n</tool_call>`;
const script = [`<think>maybe ${write('drafted.txt')} or mention <tool_call alone</think>\n\n${write('real.txt')}`, '<think>hm</think>\n\nDone.'];
const histories = [];
let turn = 0;
let streamed = '';
const orchestrator = new Orchestrator(
  { data: { baseUrls: {}, agents: {}, routing: {}, skills: { enabled: false, dirs: [], pinned: [] } } },
  { get: () => null, has: () => false },
  { exhausted: () => false, record() {} },
  { of: () => [], ollamaRunning: false },
  async ({ history, onDelta }) => {
    histories.push(history);
    const text = script[turn++];
    for (let i = 0; i < text.length; i += 4) onDelta?.(text.slice(i, i + 4));
    return { text, usage: { input: 1, output: 1 } };
  },
);
await orchestrator.agentChat(
  { provider: 'lmstudio', modelId: 'qwen', system: 's', messages: [{ role: 'user', content: 'go' }] },
  { workspaceDir: ws, permission: 'edit', approve: async () => true, beforeWrite: () => {} },
  (t) => (streamed += t),
);
assert.ok(existsSync(path.join(ws, 'real.txt')));
assert.ok(!existsSync(path.join(ws, 'drafted.txt')), 'a tool call inside thinking ran');
assert.ok(!JSON.stringify(histories[1]).includes('<think>'));
assert.match(streamed, /Done\./);
console.log('local + failover: all assertions passed');
