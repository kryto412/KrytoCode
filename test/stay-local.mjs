// With a model running on this computer, nothing may go to an online one until the user picks it. Offline.
// Run: node test/stay-local.mjs
import assert from 'node:assert/strict';
import { defaultModel, helperModel, onThisComputer } from '../src/lib/roles.ts';
import { fallbackOrder } from '../src/lib/failover.ts';
import { shortTitle } from '../src/lib/title.ts';

const m = (provider, modelId, tier = 'free', status) => ({ id: `${provider}:${modelId}`, provider, modelId, name: modelId, tier, ...(status ? { health: { status } } : {}) });
const kilo = m('kilo', 'kilo-auto/free');
const big = m('openrouter', 'x/deepseek-r1:free');
const groq = m('groq', 'llama');
const paid = m('anthropic', 'claude-opus', 'paid');
const local = m('lmstudio', 'qwen/qwen3.5-9b', 'local');
const second = m('ollama', 'gemma', 'local');
// Ollama lists these beside the local ones, but they are answered on its servers.
const ollamaCloud = m('ollama', 'gpt-oss:120b-cloud', 'local');

assert.ok(onThisComputer(local) && !onThisComputer(kilo) && !onThisComputer(ollamaCloud));

// The default for every kind of agent, whatever else is connected and in whatever order.
for (const role of ['easy', 'hard']) {
  assert.equal(defaultModel(role, [kilo, big, paid, ollamaCloud, local])?.id, local.id, role);
  assert.equal(defaultModel(role, [kilo, big, { ...local, health: { status: 'down' } }])?.id, local.id, `${role}: a local model resting after an error is still the default`);
  // The local model was in use and is not running now: wait for the user instead of going online.
  assert.equal(defaultModel(role, [kilo, big, paid, ollamaCloud], true), undefined, role);
}
assert.equal(defaultModel('easy', [m('lmstudio', 'resting', 'local', 'down'), second])?.id, second.id);
// Someone who never had a local model keeps the old defaults.
assert.equal(defaultModel('easy', [big, kilo])?.id, kilo.id);
assert.equal(defaultModel('hard', [kilo, big])?.id, big.id);
assert.equal(defaultModel('easy', []), undefined);

// Small side jobs (Side Chat, compacting, improving a prompt) follow the same rule.
assert.equal(helperModel([groq, ollamaCloud, local], kilo)?.id, local.id);
assert.equal(helperModel([kilo, groq], undefined), undefined, 'no model in use, so nothing is sent');
assert.equal(helperModel([kilo, groq], kilo)?.id, groq.id);

// A failing local model may hand over to another local one, never to an online one.
assert.deepEqual(fallbackOrder([kilo, groq, ollamaCloud, local], local), []);
assert.deepEqual(fallbackOrder([kilo, second, ollamaCloud, local], local).map((x) => x.id), [second.id]);
// An online model may still hand over to a local one.
assert.ok(fallbackOrder([groq, local], groq).some((x) => x.id === local.id));

// Task titles end at a word.
assert.equal(shortTitle('Fix the total'), 'Fix the total');
assert.equal(shortTitle('Fix the cart total so it updates when the quantity changes. Keep the existing tests.'), 'Fix the cart total so it updates when the…');
assert.equal(shortTitle('  Fix\n\nthis   bug '), 'Fix this bug');
assert.equal(shortTitle('x'.repeat(80)), `${'x'.repeat(47)}…`);
console.log('stay-local: ok');
