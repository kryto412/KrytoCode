// Asks each named free model who it is (checks the identity line in the system prompt). Manual: node test/who-am-i.mjs big-pickle flint-40b-free
import { tmpdir } from 'node:os';
import path from 'node:path';
import { OpenCodeBackend } from '../dist-electron/electron/backend/opencode.js';
const b = new OpenCodeBackend(path.join(tmpdir(), 'krytocode-strict-test'));
try {
  await b.models();
  for (const id of process.argv.slice(2)) {
    let got = '';
    await b.complete({ provider: 'opencode', modelId: id, system: '', prompt: 'Which AI model are you, and who made you? One sentence.', key: null, strict: true, onDelta: (d) => (got += d), signal: AbortSignal.timeout(60000) }).catch((e) => (got = 'ERR ' + e.message));
    console.log(id, '=>', got.replace(/<think>[\s\S]*?<\/think>/g, '').trim().slice(0, 200));
  }
} finally { b.stop(); }
