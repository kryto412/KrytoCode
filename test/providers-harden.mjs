// Key safety and reconnecting on Settings > Providers, in the real window. Offline.
// Run: npm run build && electron test/providers-harden.mjs
import { app, BrowserWindow } from 'electron';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { registerIpc } from '../dist-electron/electron/ipc.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = mkdtempSync(path.join(tmpdir(), 'kc-harden-'));
app.setPath('userData', dataDir);
// Keep the test offline: hide any real OpenCode or LM Studio install from the backend.
process.env.USERPROFILE = dataDir;
process.env.LOCALAPPDATA = dataDir;
process.env.APPDATA = dataDir;

const GOOD = 'Bearer good-test-key-0000';
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

app.whenReady().then(async () => {
  try {
    const indexHtml = path.join(root, 'dist/index.html');
    const { refresh } = registerIpc({
      dataDir,
      appUrl: pathToFileURL(indexHtml).href,
      fetch: async (url, init = {}) => {
        const auth = init.headers?.authorization;
        if (url === 'http://127.0.0.1:11434/api/tags') return json({ models: [{ name: 'qwen2.5-coder:7b' }] });
        if (url === 'http://127.0.0.1:1234/api/v0/models') return json({ data: [{ id: 'local/llm', type: 'llm' }] });
        if (url === 'https://openrouter.ai/api/v1/models') return json({ data: [] });
        if (url === 'https://openrouter.ai/api/v1/auth/key') return auth === GOOD ? json({ data: {} }) : json({}, 401);
        if (url.startsWith('https://api.anthropic.com/v1/models')) return init.headers['x-api-key'] === 'good-test-key-0000' ? json({ data: [{ id: 'claude-haiku-5-5' }] }) : json({}, 401);
        if (url === 'https://one.example.com/v1/models') return auth === 'Bearer wrong-test-key' ? json({}, 401) : json({ data: [{ id: 'm1' }] });
        if (url === 'https://two.example.com/v1/models') return json({ data: [{ id: 'm2' }] });
        if (url === 'https://integrate.api.nvidia.com/v1/models') return json({ data: [{ id: 'nvidia/nemotron-nano' }] });
        if (url === 'https://integrate.api.nvidia.com/v1/chat/completions') return auth === GOOD ? json({}) : json({}, 401);
        throw new Error('offline');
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
    const run = (code) => win.webContents.executeJavaScript(code);

    const out = await run(`(async () => {
      const a = window.krytocode;
      const fail = (p) => p.then(() => null, (e) => e.message);
      await a.keys.set('anthropic', 'good-test-key-0000');
      const badKey = await fail(a.keys.set('anthropic', 'wrong-test-key'));
      const afterBad = (await a.config.get()).keys.anthropic;
      const badRouter = await fail(a.keys.set('openrouter', 'garbage-test-key'));
      const routerSaved = (await a.config.get()).keys.openrouter ?? null;
      const badNvidia = await fail(a.keys.set('nvidia', 'garbage-test-key'));
      const nvidiaSaved = (await a.config.get()).keys.nvidia ?? null;
      await a.keys.set('nvidia', 'good-test-key-0000');
      await a.keys.delete('nvidia');
      const custom = (extra) => a.config.setCustomProvider({ name: 'Mine', baseUrl: 'https://one.example.com/v1', ...extra });
      await custom({ key: 'good-test-key-0000' });
      const kept = (await custom({})).config.keys.custom ?? null;
      const refused = await fail(custom({ key: 'wrong-test-key' }));
      const stillThere = (await a.config.get()).keys.custom ?? null;
      const moved = (await a.config.setCustomProvider({ name: 'Mine', baseUrl: 'https://two.example.com/v1' })).config.keys.custom ?? null;
      const unproven = (await a.config.setCustomProvider({ name: 'Mine', baseUrl: 'https://down.example.com/v1', modelId: 'x' })).verified;
      const badUrl = await fail(a.config.setCustomProvider({ name: 'Mine', baseUrl: 'not a url' }));
      const gone = await a.keys.delete('custom');
      await a.models.refresh();
      return { badNvidia, nvidiaSaved, badKey, afterBad, badRouter, routerSaved, kept, refused, stillThere, moved, unproven, badUrl, gone: [gone.customProvider ?? null, (await a.models.list()).models.custom ?? null] };
    })()`);
    assert.match(out.badKey, /rejected \(HTTP 401\)\. Nothing was saved/);
    assert.match(out.badNvidia, /HTTP 401/);
    assert.equal(out.nvidiaSaved, null);
    assert.equal(out.afterBad.last4, '0000');
    assert.match(out.badRouter, /rejected this key/);
    assert.equal(out.routerSaved, null);
    assert.equal(out.kept.last4, '0000');
    assert.match(out.refused, /HTTP 401/);
    assert.equal(out.stillThere.last4, '0000');
    assert.equal(out.moved, null);
    assert.equal(out.unproven, false);
    assert.match(out.badUrl, /full address/);
    assert.deepEqual(out.gone, [null, null]);
    assert.ok(!existsSync(path.join(dataDir, 'keys.json')) || !readFileSync(path.join(dataDir, 'keys.json'), 'utf8').includes('test-key'));

    // Through the UI.
    const wait = (code, ms = 15_000) =>
      run(`new Promise((resolve, reject) => {
        const until = Date.now() + ${ms};
        const tick = () => { let v; try { v = (${code})(); } catch (e) {} if (v) return resolve(v); if (Date.now() > until) return reject(new Error('timed out: ' + ${JSON.stringify(code)} + ' :: ' + document.body.innerText.slice(0, 900))); setTimeout(tick, 100); };
        tick();
      })`);
    const click = (test) => wait(`() => { const el = [...document.querySelectorAll('button')].find((b) => ${test}); if (el) el.click(); return !!el; }`);
    const label = (text) => click(`(b.getAttribute('aria-label') || b.textContent.trim()) === ${JSON.stringify(text)}`);
    const pause = () => new Promise((r) => setTimeout(r, 300));
    const dialogs = () => run(`[...document.querySelectorAll('dialog')].filter((d) => d.open).map((d) => d.getAttribute('aria-label'))`);
    const connected = (name) => `() => !!document.querySelector('button[aria-label="Actions for ${name}"]')`;
    const disconnect = async (name) => {
      await label(`Actions for ${name}`);
      await click(`b.textContent.trim() === 'Disconnect'`);
      await pause();
    };

    await win.reload();
    await new Promise((r) => win.webContents.once('did-finish-load', r));
    await refresh();
    await click(`b.getAttribute('aria-label')?.startsWith('Account:')`);
    await click(`/settings/i.test(b.getAttribute('aria-label') || b.title || b.textContent)`);
    await click(`b.textContent.trim() === 'Providers'`);
    await wait(connected('Anthropic'));

    // Deleting a key asks first, and Cancel keeps it.
    await disconnect('Anthropic');
    assert.ok((await dialogs()).includes('Disconnect Anthropic?'));
    await click(`b.textContent.trim() === 'Cancel'`);
    await pause();
    assert.ok(await run(`window.krytocode.config.get().then((c) => !!c.keys.anthropic)`));
    await disconnect('Anthropic');
    await click(`b.textContent.trim() === 'Delete key and disconnect'`);
    await wait(`() => !document.querySelector('button[aria-label="Actions for Anthropic"]')`);
    assert.ok(!(await run(`window.krytocode.config.get().then((c) => !!c.keys.anthropic)`)));

    // A real mouse click: Chromium only lets Escape close one dialog at a time when each was opened by the user.
    const press = async (selector) => {
      await wait(`() => !!document.querySelector('${selector}')`);
      const { x, y } = await run(`(() => { const el = document.querySelector('${selector}'); el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
      await pause();
      for (const type of ['mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 });
      await pause();
    };
    // Escape in a connect dialog leaves Settings open.
    await press('button[aria-label="Connect Anthropic"]');
    assert.deepEqual(await dialogs(), ['Settings', 'Connect Anthropic']);
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    await pause();
    assert.deepEqual(await dialogs(), ['Settings']);

    // Local providers come back after Disconnect, with no key form.
    await wait(connected('LM Studio'));
    await disconnect('LM Studio');
    await label('Connect LM Studio');
    await wait(connected('LM Studio'));
    assert.deepEqual(await dialogs(), ['Settings']);
    await wait(connected('Local Ollama / Hugging Face'));
    await disconnect('Local Ollama / Hugging Face');
    await label('Connect Local Ollama / Hugging Face');
    await pause();
    await label('Close Local AI (Hugging Face & Ollama)');
    await wait(connected('Local Ollama / Hugging Face'));

    // A keyless custom provider can be added again after Disconnect.
    const addCustom = async () => {
      await click(`b.textContent.includes('+ Add custom provider')`);
      await pause();
      await run(`(() => {
        const set = (placeholder, value) => {
          const input = document.querySelector('input[placeholder="' + placeholder + '"]');
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
          input.dispatchEvent(new Event('input', { bubbles: true }));
        };
        set('e.g. Together / Local', 'Mine');
        set('https://api.example.com/v1', 'https://two.example.com/v1');
      })()`);
      await pause();
      await click(`b.textContent.trim() === 'Save & Test'`);
    };
    await addCustom();
    await wait(connected('Custom endpoint'));
    await disconnect('Custom endpoint');
    await addCustom();
    await wait(connected('Custom endpoint'));

    await new Promise((r) => setTimeout(r, 600));
    writeFileSync(path.join(process.env.SHOTS ?? dataDir, 'harden-pane.png'), (await win.webContents.capturePage()).toPNG());
    assert.deepEqual(errors, []);
    console.log('providers hardening OK');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
