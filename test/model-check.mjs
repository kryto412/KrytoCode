// Checking every model: results in order, timeouts, health marks failures as resting, one provider at a time. Offline.
// Run after `tsc -p tsconfig.electron.json`: node test/model-check.mjs
import assert from 'node:assert/strict';
import { checkModels } from '../dist-electron/electron/backend/modelCheck.js';
import { ModelHealth } from '../dist-electron/electron/backend/health.js';

const health = new ModelHealth();
const tries = {};
const busy = new Map();
let overlap = false;
const complete = async ({ provider, modelId, strict }) => {
  assert.equal(strict, true);
  if (busy.get(provider)) overlap = true;
  busy.set(provider, true);
  try {
    await new Promise((r) => setTimeout(r, 20));
    if (modelId === 'broken') throw new Error('HTTP 404 no such model');
    if (modelId === 'limited') throw new Error('OVHcloud returned HTTP 429. Rate limit reached');
    if (modelId === 'flaky') {
      tries.flaky = (tries.flaky ?? 0) + 1;
      if (tries.flaky === 1) throw new Error('HTTP 429 rate limit');
    }
    if (modelId === 'silent') return { text: '  ', usage: { input: 0, output: 0 } };
    if (modelId === 'hangs') await new Promise(() => {}); // ignores the signal on purpose
    return { text: 'OK', usage: { input: 1, output: 1 } };
  } finally {
    busy.set(provider, false);
  }
};

const items = [
  { provider: 'groq', modelId: 'good' },
  { provider: 'groq', modelId: 'broken' },
  { provider: 'kilo', modelId: 'hangs' },
  { provider: 'groq', modelId: 'silent' },
  { provider: 'ovh', modelId: 'good' },
  { provider: 'ovh', modelId: 'limited' },
  { provider: 'ovh', modelId: 'flaky' },
];
const seen = [];
const results = await checkModels(items, { complete, health, keyFor: () => null, baseUrlFor: () => undefined }, { timeoutMs: 200, retryAfterMs: 10, spacingMs: 5, onResult: (r, done, total) => seen.push([r.modelId, done, total]) });

assert.deepEqual(results.map((r) => [r.provider, r.modelId, r.ok]), [
  ['groq', 'good', true],
  ['groq', 'broken', false],
  ['kilo', 'hangs', false],
  ['groq', 'silent', false],
  ['ovh', 'good', true],
  ['ovh', 'limited', false],
  ['ovh', 'flaky', true],
]);
// A rate limit is retried once, then rests only minutes.
assert.equal(results[5].busy, true);
assert.equal(tries.flaky, 2);
const limited = health.view()['ovh:limited'];
assert.ok(limited.retryAt - Date.now() <= 5 * 60 * 1000, 'busy rests minutes');
assert.match(results[1].error, /HTTP 404/);
assert.equal(results[2].error, 'No reply in 0s');
assert.equal(results[3].error, 'Empty reply');
assert.equal(seen.length, 7);
assert.deepEqual(seen.map((s) => s[1]), [1, 2, 3, 4, 5, 6, 7]);
assert.ok(!overlap, 'one provider never runs two checks at once');

for (const r of results) assert.equal(health.status(r.provider, r.modelId), r.ok ? 'unknown' : 'down', r.modelId);
assert.equal(results[1].busy, undefined, 'a 404 is not busy');
// A failed check rests for hours, not minutes.
const entry = health.view()['groq:broken'];
assert.ok(entry.retryAt - Date.now() > 4 * 60 * 60 * 1000, 'rests for hours');

// Cancelling stops the rest without marking them broken.
const controller = new AbortController();
const health2 = new ModelHealth();
const slow = async ({ signal }) => {
  controller.abort();
  await new Promise((r) => setTimeout(r, 10));
  if (signal.aborted) throw new Error('aborted');
  return { text: 'OK', usage: { input: 0, output: 0 } };
};
const cancelled = await checkModels(items.slice(0, 2), { complete: slow, health: health2, keyFor: () => null, baseUrlFor: () => undefined }, { signal: controller.signal });
assert.ok(cancelled.every((r) => !r.ok));
assert.deepEqual(health2.view(), {});

console.log('model-check: all assertions passed');

// OpenCode's shared free limit is busy, not broken; Google's quota is a real failure.
{
  const h = new ModelHealth();
  const out = await checkModels(
    [{ provider: 'opencode', modelId: 'big-pickle' }, { provider: 'opencode', modelId: 'google/gemini-pro-latest' }],
    {
      complete: async ({ modelId }) => {
        throw new Error(modelId === 'big-pickle' ? 'big-pickle failed (provider.free-limit): OpenCode: Free usage limit reached.' : 'OpenCode: You exceeded your current quota');
      },
      health: h,
      keyFor: () => null,
      baseUrlFor: () => undefined,
    },
    { retryAfterMs: 5, spacingMs: 5 },
  );
  assert.deepEqual(out.map((r) => Boolean(r.busy)), [true, false]);
  console.log('model-check: busy vs broken OK');
}
