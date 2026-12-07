// After a failover the answering model hears its own name and the reply reports which model answered. Offline.
// Run after `tsc -p tsconfig.electron.json`: node test/failover-identity.mjs
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { retellIdentity } from '../src/lib/failover.ts';
import { OpenCodeBackend, ModelError } from '../dist-electron/electron/backend/opencode.js';
import { ModelHealth } from '../dist-electron/electron/backend/health.js';
import { addUsage } from '../dist-electron/electron/backend/orchestrator.js';

// The identity line is replaced, names with dots included, and added when missing.
const system = 'You are the Default agent. Helps. The model answering is Gemini 2.5 Flash. If earlier replies name a different model, do not repeat that claim.';
const retold = retellIdentity(system, 'Gemini Flash-Lite Latest');
assert.ok(retold.includes('The model answering is Gemini Flash-Lite Latest. If earlier'), retold);
assert.ok(!retold.includes('2.5'), retold);
assert.equal(retellIdentity(`${system}\nThe model answering is now Big Pickle.`, 'X').match(/The model answering is/g).length, 2);
assert.ok(!retellIdentity(`${system}\nThe model answering is now Big Pickle.`, 'X').includes('Pickle'));
assert.equal(retellIdentity('Be brief.', 'X'), 'Be brief.\nThe model answering is X.');
assert.equal(retellIdentity('', 'X'), 'The model answering is X.');

// OpenCode's own failover: the first model is unavailable, the second answers.
const b = new OpenCodeBackend(path.join(tmpdir(), 'krytocode-identity-test'), new ModelHealth());
b.start = async () => {};
b.connectedIds = ['google/gemini-4-neon', 'google/gemini-flash-lite-latest'];
b.names = new Map([['google/gemini-flash-lite-latest', 'Gemini Flash-Lite Latest']]);
const seen = [];
b.once = async (req) => {
  seen.push(req);
  if (req.modelId === 'google/gemini-4-neon') throw new ModelError('unavailable', 'model not found');
  req.onDelta?.('hi');
  return { text: 'hi', usage: { input: 10, output: 2 } };
};
let text = '';
const result = await b.complete({ provider: 'opencode', modelId: 'google/gemini-4-neon', system: 'The model answering is Gemini 4 Neon.', prompt: 'who are you', key: null, onDelta: (d) => (text += d) });
assert.equal(seen[1].modelId, 'google/gemini-flash-lite-latest');
assert.equal(seen[1].system, 'The model answering is Gemini Flash-Lite Latest.');
assert.equal(result.usage.modelId, 'google/gemini-flash-lite-latest');
assert.match(text, /gemini-4-neon was unavailable, so google\/gemini-flash-lite-latest answered/);

// No switch, no model id on the usage.
const direct = await b.complete({ provider: 'opencode', modelId: 'google/gemini-flash-lite-latest', system: 's', prompt: 'p', key: null });
assert.equal(direct.usage.modelId, undefined);

// Totals over tool rounds keep the last model that answered.
const total = { input: 0, output: 0 };
addUsage(total, { input: 1, output: 1, modelId: 'a' });
addUsage(total, { input: 1, output: 1 });
assert.deepEqual(total, { input: 2, output: 2, modelId: 'a' });
console.log('failover-identity: ok');
