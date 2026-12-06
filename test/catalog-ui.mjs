// The real window: connect a models.dev catalog provider from Settings, chat through it, disconnect.
// Run: npm run build && electron test/catalog-ui.mjs   (offline: every endpoint is stubbed)
import { app, BrowserWindow } from 'electron';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseCatalog, ProviderCatalog } from '../dist-electron/electron/backend/catalog.js';
import { registerIpc } from '../dist-electron/electron/ipc.js';
import { fallbackOrder } from '../src/lib/failover.ts';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = mkdtempSync(path.join(tmpdir(), 'kc-catalog-'));
app.setPath('userData', dataDir);
// Keep the test offline: hide any real OpenCode or LM Studio install from the backend.
process.env.USERPROFILE = dataDir;
process.env.LOCALAPPDATA = dataDir;
process.env.APPDATA = dataDir;

const compat = '@ai-sdk/openai-compatible';
const chat = (id, cost, extra = {}) => ({ id, name: id, tool_call: true, cost, modalities: { output: ['text'] }, ...extra });
const free = { input: 0, output: 0 };
const models = (...list) => Object.fromEntries(list.map((m) => [m.id, m]));
const API = {
  zai: { name: 'Z.AI', npm: compat, api: 'https://api.z.ai/api/paas/v4', doc: 'https://docs.z.ai', models: models(chat('glm-paid', { input: 1, output: 2 }), chat('glm-flash', free), chat('old', free, { status: 'deprecated' }), chat('painter', free, { modalities: { output: ['image'] } })) },
  'some-coding-plan': { name: 'Some Coding Plan', npm: compat, api: 'https://plan.example.com/v1', models: models(chat('big', free)) },
  cohere: { name: 'Cohere', npm: '@ai-sdk/cohere', models: models(chat('command', free)) },
  opencode: { name: 'OpenCode Zen', npm: compat, api: 'https://opencode.ai/zen/v1', models: models(chat('big-pickle', free)) },
  plain: { name: 'Plain HTTP', npm: compat, api: 'http://insecure.example.com/v1', models: models(chat('m', free)) },
  templated: { name: 'Templated', npm: compat, api: 'https://${ACCOUNT}.example.com/v1', models: models(chat('m', free)) },
  'bad id': { name: 'Bad id', npm: compat, api: 'https://x.example.com/v1', models: models(chat('m', free)) },
};

const wait = (win, code, ms = 15_000) =>
  win.webContents.executeJavaScript(`new Promise((resolve, reject) => {
    const until = Date.now() + ${ms};
    const tick = () => { let v; try { v = (${code})(); } catch (e) {} if (v) return resolve(v); if (Date.now() > until) return reject(new Error('timed out: ' + ${JSON.stringify(code)} + ' :: ' + document.body.innerText.slice(0, 600))); setTimeout(tick, 100); };
    tick();
  })`);
const click = (win, selector) => wait(win, `() => { const el = [...document.querySelectorAll('button')].find((b) => ${selector}); if (el) el.click(); return !!el; }`);

app.whenReady().then(async () => {
  try {
    const parsed = parseCatalog(API);
    assert.deepEqual(parsed.map((p) => p.id), ['md:cohere', 'md:some-coding-plan', 'md:zai']);
    const zai = parsed.find((p) => p.id === 'md:zai');
    assert.deepEqual(zai.models.map((m) => [m.id, m.free]), [['glm-flash', true], ['glm-paid', false]]);
    assert.equal(parsed.find((p) => p.id === 'md:some-coding-plan').free, 0);
    assert.deepEqual([parsed.find((p) => p.id === 'md:cohere').host, parsed.find((p) => p.id === 'md:cohere').free], ['api.cohere.ai', 0]);
    const tricky = parseCatalog({
      'kimi-code-plan-global': { name: 'Kimi For Coding', npm: compat, api: 'https://k.example.com/v1', models: models(chat('k3', free)) },
      router: { name: 'Router', npm: compat, api: 'https://r.example.com/v1', models: models(chat('openrouter/auto', free), chat('auto-model', free), chat('kilo-auto/free', free)) },
    });
    assert.deepEqual(tricky.flatMap((p) => p.models.filter((m) => m.free).map((m) => m.id)), ['kilo-auto/free']);
    // A model list anyone can read does not prove a key; a free chat call does.
    const open = new ProviderCatalog(mkdtempSync(path.join(tmpdir(), 'kc-open-')), async (url, init) =>
      new Response('{}', { status: url.endsWith('/chat/completions') && init.headers.authorization !== 'Bearer right' ? 401 : 200 }));
    await assert.rejects(open.checkKey(zai, 'wrong'), /rejected this key/);
    assert.equal(await open.checkKey(zai, 'right'), true);
    assert.equal(await open.checkKey({ ...zai, models: zai.models.filter((m) => !m.free) }, 'wrong'), false);
    const order = fallbackOrder(
      [
        { provider: 'opencode', modelId: 'big-pickle', tier: 'free' },
        { provider: 'md:zai', modelId: 'glm-paid', tier: 'paid' },
        { provider: 'md:zai', modelId: 'glm-flash', tier: 'free' },
      ],
      { provider: 'lmstudio', modelId: 'x' },
    );
    assert.deepEqual(order.map((m) => m.modelId), ['glm-flash', 'big-pickle']);

    const indexHtml = path.join(root, 'dist/index.html');
    let catalogUrl = API.zai.api;
    const seen = [];
    const calls = [];
    const { refresh } = registerIpc({
      dataDir,
      appUrl: pathToFileURL(indexHtml).href,
      fetch: async (url, init) => {
        if (url === 'https://models.dev/api.json') return new Response(JSON.stringify({ ...API, zai: { ...API.zai, api: catalogUrl } }));
        if (url === 'https://api.z.ai/api/paas/v4/models') {
          seen.push(init.headers.authorization);
          return new Response('{}', { status: init.headers.authorization === 'Bearer good-test-key-0000' ? 200 : 401 });
        }
        throw new Error('offline');
      },
      complete: async ({ provider, modelId, baseUrl, key, onDelta }) => {
        calls.push([provider, modelId, baseUrl, key]);
        onDelta?.('CATALOG ANSWER');
        return { text: 'CATALOG ANSWER', usage: { input: 1, output: 1 } };
      },
    });
    const win = new BrowserWindow({
      show: false,
      width: 1200,
      height: 900,
      webPreferences: { sandbox: true, contextIsolation: true, preload: path.join(root, 'dist-electron/electron/preload.cjs'), offscreen: true },
    });
    const errors = [];
    win.webContents.on('console-message', (event) => event.level === 'error' && errors.push(event.message));
    await win.loadFile(indexHtml);
    await refresh();
    const shot = async (name) => {
      await new Promise((r) => setTimeout(r, 600));
      writeFileSync(path.join(process.env.SHOTS ?? dataDir, name), (await win.webContents.capturePage()).toPNG());
    };

    // Open Settings > Providers through the UI.
    await click(win, `b.getAttribute('aria-label')?.startsWith('Account:')`);
    await click(win, `/settings/i.test(b.getAttribute('aria-label') || b.title || b.textContent)`);
    await click(win, `b.textContent.trim() === 'Providers'`);
    await click(win, `b.getAttribute('aria-label') === 'Connect Z.AI'`);
    await wait(win, `() => document.body.innerText.includes('api.z.ai')`);
    const submit = async (key) => {
      await win.webContents.executeJavaScript(`(() => {
        const input = document.querySelector('input[type=password]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(key)});
        input.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      await new Promise((r) => setTimeout(r, 100));
      await click(win, `b.textContent.trim() === 'Save & Test'`);
    };
    await submit('wrong-test-key-1111');
    await wait(win, `() => document.body.innerText.includes('Z.AI rejected this key (HTTP 401).')`);
    await shot('catalog-rejected.png');
    await submit('good-test-key-0000');
    await wait(win, `() => !document.querySelector('input[type=password]') && document.body.innerText.includes('2 models')`);
    await click(win, `b.textContent.trim() === 'Browse all providers' || b.getAttribute('aria-label') === 'Change key for Z.AI'`);
    await new Promise((r) => setTimeout(r, 300));
    await win.webContents.executeJavaScript(`document.querySelector('input[aria-label="Search the provider catalog"]')?.scrollIntoView({ block: 'center' })`);
    await shot('catalog-pane.png');

    // The catalog moving afterwards must not move the saved key.
    catalogUrl = 'https://elsewhere.example.com/v1';
    const out = await win.webContents.executeJavaScript(`(async () => {
      const a = window.krytocode;
      await a.chat.send('t1', { provider: 'md:zai', modelId: 'glm-flash', system: 's', messages: [{ role: 'user', content: 'hi' }] });
      const quota = await a.quota.get();
      const viaKeys = await a.keys.set('md:zai', 'x-test-key').then(() => null, (e) => e.message);
      const unknown = await a.providers.connect('md:nope', 'x-test-key').then(() => null, (e) => e.message);
      const badUrl = await a.config.setBaseUrl('md:zai', 'https://elsewhere.example.com').then(() => null, (e) => e.message);
      return { quota: quota.find((q) => q.provider === 'md:zai')?.month, viaKeys, unknown, badUrl, config: await a.config.get() };
    })()`);
    assert.deepEqual(calls.at(-1), ['md:zai', 'glm-flash', 'https://api.z.ai/api/paas/v4', 'good-test-key-0000']);
    assert.deepEqual(out.quota, { input: 1, output: 1 });
    assert.match(out.viaKeys, /from the catalog/);
    assert.match(out.unknown, /not in the provider catalog/);
    assert.match(out.badUrl, /fixed endpoint/);
    assert.deepEqual(out.config.catalog, { 'md:zai': { name: 'Z.AI' } });
    for (const file of ['keys.json', 'models.json', 'config.json']) assert.ok(!readFileSync(path.join(dataDir, file), 'utf8').includes('test-key'), file);

    const gone = await win.webContents.executeJavaScript(`(async () => {
      const config = await window.krytocode.keys.delete('md:zai');
      return { config, models: (await window.krytocode.models.list()).models['md:zai'] ?? null };
    })()`);
    assert.deepEqual([gone.config.catalog, gone.config.baseUrls['md:zai'] ?? null, gone.models], [{}, null, null]);
    assert.deepEqual(errors, []);
    console.log('catalog UI OK');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
