// Real renderer -> preload -> main round-trip with a stubbed model. Run: npm run build && electron test/ipc-roundtrip.mjs
import { app, BrowserWindow } from 'electron';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { registerIpc } from '../dist-electron/electron/ipc.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = mkdtempSync(path.join(tmpdir(), 'krytocode-ipc-'));
app.setPath('userData', dataDir);
// Keep the test offline: hide any real OpenCode install from the backend.
process.env.USERPROFILE = dataDir; // no real `lms` either
process.env.LOCALAPPDATA = dataDir;
process.env.APPDATA = dataDir;

app.whenReady().then(async () => {
  try {
    const indexHtml = path.join(root, 'dist/index.html');
    // Offline stand-in for every network endpoint the backend reads.
    const replies = {
      'http://127.0.0.1:11434/api/tags': { models: [{ name: 'qwen2.5-coder:7b' }, { name: 'nomic-embed-text' }] },
      'https://openrouter.ai/api/v1/models': { data: [
        { id: 'a/one:free', context_length: 8000, top_provider: {}, pricing: { prompt: '0', completion: '0' } },
        { id: 'b/zero', context_length: 8000, top_provider: {}, pricing: { prompt: '0', completion: '0' } },
        { id: 'c/paid', context_length: 8000, top_provider: {}, pricing: { prompt: '0.001', completion: '0.002' } },
        { id: 'd/auto', context_length: 8000, top_provider: {}, pricing: { prompt: '-1', completion: '-1' } },
      ] },
      'https://openrouter.ai/api/v1/auth/key': { data: { limit: 10, limit_remaining: 4 } },
      'https://api.anthropic.com/v1/models?limit=100': { data: [{ id: 'claude-haiku-5-5' }, { id: 'claude-opus-5-5' }] },
    };
    const { refresh } = registerIpc({
      dataDir,
      fetch: async (url) => {
        if (!(url in replies)) throw new Error('offline');
        return new Response(JSON.stringify(replies[url]));
      },
      appUrl: pathToFileURL(indexHtml).href,
      complete: async ({ modelId }) => ({ text: `stub:${modelId}`, usage: { input: 100, output: 50 } }),
    });
    const win = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true, contextIsolation: true, preload: path.join(root, 'dist-electron/electron/preload.cjs') },
    });
    await win.loadFile(indexHtml);
    await refresh();

    const result = await win.webContents.executeJavaScript(`(async () => {
      const a = window.krytocode;
      const fail = (p) => p.then(() => null, (e) => e.message);
      const free = await a.models.syncFree();
      const ollama = await a.models.detectOllama();
      const localOnly = await a.orchestrator.plan('Plan the cache.', { agentId: 'orchestrator' });
      await a.keys.set('anthropic', 'test-key-not-real-1234');
      const keyed = await a.keys.set('openrouter', 'test-key-not-real-5678');
      await a.config.setLocalFirst(true);
      const trace = await a.orchestrator.run('Fix the crash. Then plan the next milestone.', { agentId: 'orchestrator' });
      const direct = await a.orchestrator.run('Fix the crash. Then plan it.', { model: { provider: 'anthropic', modelId: 'claude-haiku-5-5' } });
      const notConnected = await fail(a.orchestrator.plan('hi', { model: { provider: 'google', modelId: 'x' } }));
      await a.config.setBudget('anthropic', { monthlyTokens: 1500 });
      const rings = {
        local: await a.quota.ring('ollama', 'qwen2.5-coder:7b'),
        free: await a.quota.ring('openrouter', 'a/one:free'),
        budget: await a.quota.ring('anthropic', 'claude-opus-5-5'),
        orKey: await a.quota.ring('openrouter', 'c/paid'),
      };
      await a.config.setAgent('build', { provider: 'anthropic', modelId: 'claude-opus-5-5', locked: true });
      const lockError = await fail(a.config.setAgent('build', { modelId: 'other' }));
      await a.agents.create({ id: 'scribe', name: 'Scribe', about: 'Write notes.' });
      const readOnly = await a.orchestrator.plan('hi', { agentId: 'scribe' });
      const capped = await a.orchestrator.plan('hi', { agentId: 'build', permission: 'read' });
      const builtinRemove = await fail(a.agents.remove('plan'));
      return { free, ollama, localOnly, keyed: keyed.keys, trace, direct, notConnected, rings, lockError, readOnly, capped, builtinRemove, leaked: typeof window.require };
    })()`);

    const route = (t) => t.steps.map((s) => [s.agentId, s.provider, s.modelId]);
    assert.deepEqual(result.free.map((m) => m.id), ['a/one:free', 'b/zero']);
    assert.deepEqual(result.ollama.models.map((m) => m.id), ['qwen2.5-coder:7b']);
    assert.deepEqual(route(result.localOnly), [['plan', 'ollama', 'qwen2.5-coder:7b']]);
    assert.deepEqual(route(result.trace), [['debugger', 'ollama', 'qwen2.5-coder:7b'], ['plan', 'openrouter', 'a/one:free']]);
    assert.deepEqual(result.trace.steps.map((s) => s.status), ['done', 'done']);
    assert.deepEqual(route(result.direct), [['default', 'anthropic', 'claude-haiku-5-5']]);
    assert.match(result.notConnected, /not connected/);
    assert.deepEqual(result.rings.local, { unlimited: true, remainingPct: 100, source: 'unmetered' });
    assert.equal(result.rings.free.unlimited, true);
    assert.equal(result.rings.budget.remainingPct, 90);
    assert.deepEqual(result.rings.orKey, { unlimited: false, remainingPct: 40, source: 'subscription' });
    assert.match(result.lockError, /locked/);
    assert.equal(result.readOnly.steps[0].permission, 'read');
    assert.equal(result.capped.steps[0].permission, 'read');
    assert.match(result.builtinRemove, /cannot be removed/);
    assert.deepEqual(result.keyed, { anthropic: { last4: '1234' }, openrouter: { last4: '5678' } });
    assert.ok(!readFileSync(path.join(dataDir, 'keys.json'), 'utf8').includes('test-key'));
    assert.ok(!readFileSync(path.join(dataDir, 'models.json'), 'utf8').includes('test-key'));
    assert.equal(result.leaked, 'undefined');
    console.log('IPC round-trip OK');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
