// Model roles (Thinker = hard, Coder = easy): which agents get which role and which model each role picks. Offline.
// Run: node test/model-roles.mjs
import assert from 'node:assert/strict';
import { roleOf, hardScore, easyScore, defaultFor, modelForRole } from '../src/lib/roles.ts';

// Planning agents think; everything else codes.
for (const id of ['orchestrator', 'plan', 'architect']) assert.equal(roleOf(id), 'hard', id);
for (const id of ['code', 'ask', 'debug', 'unknown-agent']) assert.equal(roleOf(id), 'easy', id);

const m = (id, tier = 'free', status) => ({ id, modelId: id, tier, ...(status ? { health: { status } } : {}) });

// Names drive the scores: big/reasoning models rank high for Thinker, small/fast ones for Coder.
assert.ok(hardScore(m('meta/llama-3.3-70b')) > hardScore(m('google/gemini-flash')));
assert.ok(easyScore(m('google/gemini-flash')) > easyScore(m('meta/llama-3.3-70b')));
assert.ok(easyScore(m('qwen/qwen-coder-mini')) > easyScore(m('google/gemini-flash')), 'coder bonus');

const free = [m('google/gemini-flash'), m('meta/llama-3.3-70b'), m('x/deepseek-r1'), m('x/gpt-5-free', 'free', 'down'), m('y/opus', 'paid')];

// Free models win over paid; a model that is down is skipped even if it would score highest.
assert.equal(defaultFor('hard', free)?.id, 'meta/llama-3.3-70b');
assert.equal(defaultFor('easy', free)?.id, 'google/gemini-flash');

// With no free models, local ones are used before anything else.
const noFree = [m('y/opus', 'paid'), m('local/qwen-72b', 'local'), m('local/phi-mini', 'local')];
assert.equal(defaultFor('hard', noFree)?.id, 'local/qwen-72b');
assert.equal(defaultFor('easy', noFree)?.id, 'local/phi-mini');

// If every model is down, still return something rather than nothing.
assert.ok(defaultFor('hard', [m('a/one', 'free', 'down')]));
assert.equal(defaultFor('hard', []), undefined);

// The user's choice wins; a choice that no longer exists falls back.
assert.equal(modelForRole('hard', free, 'y/opus')?.id, 'y/opus');
assert.equal(modelForRole('easy', free, 'x/deepseek-r1')?.id, 'x/deepseek-r1');
assert.equal(modelForRole('hard', free, 'gone/model')?.id, 'meta/llama-3.3-70b');
// Coder with no choice takes the first free model that is up (see stay-local.mjs for local ones).
assert.equal(modelForRole('easy', free)?.id, 'google/gemini-flash');
assert.equal(modelForRole('easy', free, 'gone/model')?.id, 'google/gemini-flash');

console.log('model-roles: ok');
