// Model health learned from replies: failures rest a model with a growing cooldown, a success clears it, and it survives a restart. Offline.
// Run after `tsc -p tsconfig.electron.json`: node test/model-health.mjs
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cooldownMs, isModelFailure, ModelHealth, withHealth } from '../dist-electron/electron/backend/health.js';

let now = 1_000_000_000_000;
const clock = () => now;
const dir = mkdtempSync(path.join(tmpdir(), 'kc-health-'));
const health = new ModelHealth(dir, clock);
let changes = 0;
health.onChange = () => changes++;

assert.equal(health.status('groq', 'llama'), 'unknown');
health.succeeded('groq', 'llama');
assert.equal(health.status('groq', 'llama'), 'ok');
assert.equal(changes, 1);
health.succeeded('groq', 'llama');
assert.equal(changes, 1, 'a healthy model answering again is not news');

health.failed('groq', 'llama', 'Groq returned HTTP 429.\n Rate limit reached');
assert.equal(health.status('groq', 'llama'), 'down');
assert.ok(health.isDown('groq', 'llama'));
assert.equal(health.view()['groq:llama'].lastError, 'Groq returned HTTP 429. Rate limit reached');
assert.equal(health.view()['groq:llama'].retryAt, now + cooldownMs(1));
now += cooldownMs(1) + 1;
assert.equal(health.status('groq', 'llama'), 'flaky', 'after the rest it may be tried again');
assert.equal(health.view()['groq:llama'].retryAt, undefined);
health.failed('groq', 'llama', 'HTTP 503');
assert.equal(health.view()['groq:llama'].fails, 2);
assert.equal(health.view()['groq:llama'].retryAt, now + cooldownMs(2));
assert.ok(cooldownMs(2) > cooldownMs(1) && cooldownMs(50) === 24 * 60 * 60_000, 'the rest grows and is capped at a day');

health.succeeded('groq', 'llama');
assert.deepEqual([health.status('groq', 'llama'), health.view()['groq:llama'].fails, health.view()['groq:llama'].lastError], ['ok', 0, undefined]);

// Survives a restart.
health.failed('opencode', 'big-pickle', 'OpenCode: Free usage limit reached');
health.flush();
assert.ok(existsSync(path.join(dir, 'model-health.json')));
const again = new ModelHealth(dir, clock);
assert.equal(again.status('opencode', 'big-pickle'), 'down');
assert.equal(again.status('groq', 'llama'), 'ok');
// Old entries are forgotten.
now += 31 * 24 * 60 * 60_000;
assert.equal(new ModelHealth(dir, clock).status('groq', 'llama'), 'unknown');
assert.ok(JSON.parse(readFileSync(path.join(dir, 'model-health.json'), 'utf8')).models);

// Only failures of the model count.
assert.ok(isModelFailure(new Error('OpenRouter returned HTTP 429. Rate limit reached')));
assert.ok(!isModelFailure(new Error('Monthly budget for OpenRouter is used up')));
assert.ok(!isModelFailure(new Error('OpenRouter returned HTTP 404. No endpoints found that support tool use')), 'missing tool support is not ill health');

const h = new ModelHealth(undefined, clock);
const ok = withHealth(h, async () => ({ text: 'hi', usage: { input: 1, output: 1 } }));
await ok({ provider: 'google', modelId: 'gemini', system: '', prompt: 'x' });
assert.equal(h.status('google', 'gemini'), 'ok');
const busy = withHealth(h, async () => { throw new Error('Google returned HTTP 503. The model is overloaded'); });
await assert.rejects(busy({ provider: 'google', modelId: 'gemini', system: '', prompt: 'x' }), /overloaded/);
assert.equal(h.status('google', 'gemini'), 'down');
const badInput = withHealth(h, async () => { throw new Error('Google returned HTTP 400. Invalid argument'); });
await assert.rejects(badInput({ provider: 'google', modelId: 'other', system: '', prompt: 'x' }));
assert.equal(h.status('google', 'other'), 'unknown');
const stopped = new AbortController();
stopped.abort();
await assert.rejects(busy({ provider: 'google', modelId: 'stopped', system: '', prompt: 'x', signal: stopped.signal }));
assert.equal(h.status('google', 'stopped'), 'unknown', 'a reply the user stopped says nothing about the model');

console.log('model-health: ok');
