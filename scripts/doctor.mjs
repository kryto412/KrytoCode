// Asks every provider for a real reply and prints exactly what failed. Run: npm run doctor
// Keys saved in the app are encrypted for the app only, so pass OPENROUTER_API_KEY to test OpenRouter.
import { tmpdir } from 'node:os';
import path from 'node:path';
import { findLmStudio, listModels, streamChat } from '../dist-electron/src/lib/llm.js';
import { ensureLmStudio } from '../dist-electron/electron/backend/lmstudio.js';
import { OpenCodeBackend } from '../dist-electron/electron/backend/opencode.js';

const LOCAL_TIMEOUT_MS = 180_000;
const CLOUD_TIMEOUT_MS = 30_000;
const request = { system: 'Answer briefly.', messages: [{ role: 'user', content: 'Reply with the word ok.' }] };
const message = (error) => (error instanceof Error ? error.message : String(error));
let working = 0;

async function ask(modelId, run) {
  const started = Date.now();
  process.stdout.write(`  ${modelId} ... `);
  try {
    const reply = await run();
    const seconds = (Date.now() - started) / 1000;
    working++;
    console.log(`OK (${seconds.toFixed(1)}s, ${(reply.usage.output / seconds).toFixed(1)} tokens/s)`);
  } catch (error) {
    console.log(`FAIL: ${message(error)}`);
  }
}

async function provider(name, check) {
  console.log(`\n${name}`);
  try {
    await check();
  } catch (error) {
    console.log(`  FAIL: ${message(error)}`);
  }
}

const direct = (id, models, timeout, extra = {}) =>
  ask(models, () => streamChat({ provider: id, modelId: models, ...request, ...extra, signal: AbortSignal.timeout(timeout) }));

await provider('LM Studio', async () => {
  await ensureLmStudio(() => findLmStudio().then(() => true, () => false));
  const { baseUrl, models } = await findLmStudio();
  console.log(`  server: ${baseUrl}`);
  if (!models.length) console.log('  no chat model downloaded');
  for (const m of models) await direct('lmstudio', m.id, LOCAL_TIMEOUT_MS, { baseUrl });
});

for (const [id, label] of [['kilo', 'Kilo'], ['pollinations', 'Pollinations'], ['ovh', 'OVHcloud']]) {
  await provider(`${label} (free, no key)`, async () => {
    // One model each: these have per-address rate limits worth keeping for real use.
    const [first] = await listModels({ provider: id });
    await direct(id, first.id, CLOUD_TIMEOUT_MS);
  });
}

await provider('Ollama', async () => {
  const models = await listModels({ provider: 'ollama' });
  if (!models.length) console.log('  running, but no model pulled');
  for (const m of models.slice(0, 3)) await direct('ollama', m.id, LOCAL_TIMEOUT_MS);
});

await provider('OpenRouter', async () => {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) return console.log('  skipped: set OPENROUTER_API_KEY to test it');
  await direct('openrouter', 'openrouter/free', CLOUD_TIMEOUT_MS, { key });
});

const opencode = new OpenCodeBackend(path.join(tmpdir(), 'krytocode-doctor'));
await provider('OpenCode (your connected accounts, then free models)', async () => {
  const models = await opencode.models();
  if (!models.length) console.log('  no free models listed');
  // `once` is the single-model call, without the fallback that would hide which model failed.
  // Every shared free model, but only the preferred one of each connected account.
  const seen = new Set();
  const wanted = models.filter((m) => !m.id.includes('/') || (!seen.has(m.id.split('/')[0]) && seen.add(m.id.split('/')[0])));
  for (const m of wanted) {
    const signal = AbortSignal.timeout(CLOUD_TIMEOUT_MS);
    await ask(m.id, async () => {
      const reply = await opencode.once({ modelId: m.id, system: request.system, prompt: request.messages[0].content, signal });
      if (signal.aborted) throw new Error('timed out');
      return reply;
    });
  }
});
opencode.stop();

console.log(working ? `\n${working} model(s) answered.` : '\nNothing answered. Start the LM Studio server (lms server start) or add an OpenRouter key.');
process.exit(working ? 0 : 1);
