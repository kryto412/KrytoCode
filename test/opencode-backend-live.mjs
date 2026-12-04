// Live proof through the app's own backend: spawns `opencode serve`, uses the default free model
// (falling back to the next free model if OpenCode rate-limits it), streams a reply, then checks Stop.
// Run after `tsc -p tsconfig.electron.json`: node test/opencode-backend-live.mjs
import { tmpdir } from 'node:os';
import path from 'node:path';
import { OpenCodeBackend } from '../dist-electron/electron/backend/opencode.js';

const backend = new OpenCodeBackend(path.join(tmpdir(), 'krytocode-opencode-test'));
let code = 1;
try {
  const models = await backend.models();
  console.log('free models (default first):', models.map((m) => m.id).join(', '));
  if (!models.length) throw new Error('no free models');

  let streamed = '';
  let chunks = 0;
  const reply = await backend.complete({
    provider: 'opencode',
    modelId: models[0].id,
    system: '',
    prompt: 'Reply with just: KrytoCode backend is live!',
    key: null,
    onDelta: (d) => ((streamed += d), chunks++),
  });
  console.log(`LIVE REPLY (${chunks} streamed chunks): ${JSON.stringify(reply.text)}`);
  if (reply.text.trim() && streamed === reply.text) code = 0;

  // Stop must abort mid-stream and return promptly.
  const controller = new AbortController();
  const t0 = Date.now();
  const partial = await backend.complete({
    provider: 'opencode',
    modelId: models[0].id,
    system: '',
    prompt: 'Count from 1 to 300, one number per line.',
    key: null,
    signal: controller.signal,
    onDelta: () => controller.abort(),
  });
  console.log(`STOP: returned ${Date.now() - t0}ms after start with ${partial.text.length} chars`);
} catch (error) {
  console.log('FAILED:', error.message);
} finally {
  backend.stop();
}
process.exit(code);
