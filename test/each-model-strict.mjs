// Asks every free OpenCode model one question with strict:true (no hopping) and reports which ones really answer.
// Run after `tsc -p tsconfig.electron.json`: node test/each-model-strict.mjs
import { tmpdir } from 'node:os';
import path from 'node:path';
import { OpenCodeBackend } from '../dist-electron/electron/backend/opencode.js';

const backend = new OpenCodeBackend(path.join(tmpdir(), 'krytocode-strict-test'));
let bad = 0;
try {
  const models = await backend.models();
  console.log('models:', models.map((m) => m.id).join(', '));
  for (const m of models) {
    let got = '';
    const t0 = Date.now();
    try {
      const r = await backend.complete({ provider: 'opencode', modelId: m.id, system: '', prompt: 'Reply with only: OK', key: null, strict: true, onDelta: (d) => (got += d), signal: AbortSignal.timeout(60000) });
      const hopped = /was unavailable, so/.test(got);
      if (!r.text.trim()) { console.log(`TIMEOUT ${m.id} (no reply in 60s)`); bad++; continue; }
      console.log(`${hopped ? 'HOPPED' : 'OK    '} ${m.id} (${Date.now() - t0}ms): ${JSON.stringify(r.text.slice(0, 60))}`);
      if (hopped) bad++;
    } catch (e) {
      console.log(`FAILED ${m.id} (${Date.now() - t0}ms): ${String(e.message).slice(0, 160)}`);
    }
  }
} finally {
  backend.stop();
}
process.exit(bad ? 1 : 0);
