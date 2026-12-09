// Free providers that need no key: listing, chatting without credentials, and fallback. Offline.
// Run after `tsc -p tsconfig.electron.json`: node test/free-keyless.mjs
import assert from 'node:assert/strict';
import { displayName, listModels, streamChat } from '../dist-electron/src/lib/llm.js';
import { fallbackOrder } from '../src/lib/failover.ts';
import { assertProvider, PROVIDER_IDS } from '../dist-electron/electron/backend/config.js';
import { isFreeModel } from '../dist-electron/electron/backend/models.js';
import { parseCatalog } from '../dist-electron/electron/backend/catalog.js';

const json = (body) => async () => new Response(JSON.stringify(body));
for (const id of ['kilo', 'pollinations', 'ovh']) {
  assert.equal(assertProvider(id), id);
  assert.ok(PROVIDER_IDS.includes(id) && isFreeModel(id, 'any'), id);
}

// Kilo: only models it marks free; the auto router leads; likely data-collecting previews are left out.
const kilo = await listModels({ provider: 'kilo', fetch: json({ data: [
  { id: 'nvidia/n:free', isFree: true, supported_parameters: ['tools'] },
  { id: 'kilo-auto/free', isFree: true, supported_parameters: ['tools'] },
  { id: 'google/lyria-3-pro-preview', isFree: false, pricing: { prompt: '0', completion: '0' } },
  { id: 'reflection/beam-contributor', isFree: true },
  { id: 'stealth/glyph-cluster', isFree: true },
  { id: 'scaledown/toolcall:free', isFree: true },
  { id: 'paid/model', isFree: false },
  { id: 'particle-ai/particle-1:free', isFree: true },
] }) });
assert.deepEqual(kilo.map((m) => [m.id, m.free, m.local]), [['kilo-auto/free', true, false], ['nvidia/n:free', true, false]]);

// OVHcloud: chat models only.
const ovh = await listModels({ provider: 'ovh', fetch: json({ data: [
  { id: 'gpt-oss-120b', max_completion_tokens: 100 },
  { id: 'Qwen3.8-27B', max_completion_tokens: 100 },
  { id: 'bge-m3', max_completion_tokens: 0 },
  { id: 'whisper-large-v3', max_completion_tokens: 0 },
  { id: 'Qwen3Guard-Gen-8B', max_completion_tokens: 100 },
  { id: 'Olala-v1.0-translate', max_completion_tokens: 100 },
  { id: 'Olala-v1.0-summarise', max_completion_tokens: 100 },
  { id: 'laguna-xs-2.1', max_completion_tokens: 100 },
] }) });
assert.deepEqual(ovh.map((m) => m.id), ['Qwen3.8-27B', 'gpt-oss-120b']);

const pollinations = await listModels({ provider: 'pollinations', fetch: json({ data: [{ id: 'openai-fast' }] }) });
assert.deepEqual(pollinations.map((m) => [m.id, m.free]), [['openai-fast', true]]);

// A chat goes out with no key and no authorization header.
const sent = [];
const sse = async (url, init) => (sent.push([url, init.headers]), new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\n'));
for (const provider of ['kilo', 'pollinations', 'ovh']) {
  const reply = await streamChat({ provider, modelId: 'm', system: 's', messages: [{ role: 'user', content: 'x' }], key: null, fetch: sse });
  assert.equal(reply.text, 'ok');
}
assert.deepEqual(sent.map(([url]) => url), [
  'https://api.kilo.ai/api/gateway/chat/completions',
  'https://text.pollinations.ai/openai/chat/completions',
  'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions',
]);
assert.ok(sent.every(([, headers]) => !headers.authorization));

// When a keyless cloud model fails, the other quick cloud ones come before the slow local model.
const m = (provider, modelId, tier = 'free') => ({ provider, modelId, tier });
const all = [m('lmstudio', 'qwen', 'local'), m('opencode', 'big-pickle'), m('ovh', 'q'), m('pollinations', 'p'), m('kilo', 'nvidia/n:free'), m('kilo', 'kilo-auto/free')];
assert.deepEqual(fallbackOrder(all, { provider: 'kilo', modelId: 'kilo-auto/free' }).map((x) => x.provider), ['kilo', 'pollinations', 'ovh', 'lmstudio']);
assert.equal(fallbackOrder(all, { provider: 'pollinations', modelId: 'p' })[0].modelId, 'kilo-auto/free');
assert.equal(fallbackOrder(all, { provider: 'opencode', modelId: 'big-pickle' })[0].provider, 'lmstudio');

// Kilo is built in now, so the key-based catalog copy is hidden.
assert.deepEqual(parseCatalog({ kilo: { npm: '@ai-sdk/openai-compatible', api: 'https://api.kilo.ai/api/gateway', models: { a: { id: 'a' } } } }), []);
assert.deepEqual(
  ['Recursive: Flint 1.1 (free)', 'MiMo-V2.6-Flash Free', 'Auto Free', 'Gemini 3 Flash (your google account)', 'x/y:free', 'Freeform 2'].map(displayName),
  ['Recursive: Flint 1.1', 'MiMo-V2.6-Flash', 'Auto Free', 'Gemini 3 Flash · google', 'x/y', 'Freeform 2'],
);
console.log('free-keyless: ok');

// OpenCode's free models refuse a request that lists no tool, so `read` is listed but never runs unasked:
// every request for it is rejected, and a model that keeps asking is given up on.
const { OpenCodeBackend, CHAT_PERMISSIONS, connectedModels } = await import('../dist-electron/electron/backend/opencode.js');
assert.deepEqual(CHAT_PERMISSIONS, [{ action: '*', resource: '*', effect: 'deny' }, { action: 'read', resource: '*', effect: 'ask' }]);
const frames = (...events) => new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('')).body;
const ev = (type, data = {}) => ({ type, data: { sessionID: 's1', ...data } });
const backend = new OpenCodeBackend('.');
const replies = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => (replies.push([String(url), JSON.parse(init.body).decision]), new Response(null, { status: 204 }));
let said = '';
await backend.readEvents(frames(ev('permission.asked', { id: 'per_1' }), ev('session.text.delta', { delta: 'hi' }), ev('session.execution.succeeded')), 's1', (d) => (said += d), { input: 0, output: 0 });
assert.equal(said, 'hi');
assert.deepEqual(replies, [['http://127.0.0.1:4096/api/session/s1/permission/per_1/reply', 'reject']]);
await assert.rejects(backend.readEvents(frames(...[1, 2, 3, 4].map((n) => ev('permission.asked', { id: `per_${n}` }))), 's1', () => {}, { input: 0, output: 0 }), /kept asking/);
globalThis.fetch = realFetch;
console.log('opencode chat permissions: ok');

// Models their provider has retired are not offered.
assert.deepEqual(
  connectedModels(['gemini-2.5-flash-lite', 'gemini-3.6-flash', 'gemini-4-neon', 'gemini-4-carbon', 'gemini-3.1-pro-preview-customtools', 'gemini-pro-latest'].map((id) => ({ id, providerID: 'google' })), [{ integrationID: 'google', active: true }]).map((m) => m.id),
  ['google/gemini-3.6-flash'],
);
console.log('retired models: ok');
