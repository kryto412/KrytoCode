// The real window: a fresh profile must pick LM Studio first, and fall back when it fails.
// Run: npm run build && electron test/ui-local.mjs
import { app, BrowserWindow } from 'electron';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { registerIpc } from '../dist-electron/electron/ipc.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = mkdtempSync(path.join(tmpdir(), 'kc-ui-'));
app.setPath('userData', dataDir);
// Keep the test offline: hide any real OpenCode install from the backend.
process.env.USERPROFILE = dataDir; // no real `lms` either
process.env.LOCALAPPDATA = dataDir;
process.env.APPDATA = dataDir;

app.whenReady().then(async () => {
  try {
    const indexHtml = path.join(root, 'dist/index.html');
    const replies = {
      'http://127.0.0.1:1234/api/v0/models': { data: [{ id: 'qwen/qwen3.5-9b', type: 'vlm' }] },
      'https://openrouter.ai/api/v1/models': { data: [{ id: 'a/one:free', context_length: 8000, top_provider: {} }] },
      // A key is checked against the account before it is saved.
      'https://openrouter.ai/api/v1/auth/key': { data: {} },
    };
    const calls = [];
    const { refresh } = registerIpc({
      dataDir,
      appUrl: pathToFileURL(indexHtml).href,
      fetch: async (url) => {
        if (!(url in replies)) throw new Error('offline');
        return new Response(JSON.stringify(replies[url]));
      },
      complete: async ({ provider, modelId, baseUrl, onDelta }) => {
        calls.push([provider, modelId, baseUrl]);
        if (provider === 'lmstudio') throw new Error('LM Studio returned HTTP 500. model crashed');
        onDelta?.('ANSWER FROM FALLBACK');
        return { text: 'ANSWER FROM FALLBACK', usage: { input: 1, output: 1 } };
      },
    });
    const win = new BrowserWindow({
      show: false,
      width: 1280,
      height: 800,
      webPreferences: { sandbox: true, contextIsolation: true, preload: path.join(root, 'dist-electron/electron/preload.cjs') },
    });
    await win.loadFile(indexHtml);
    await win.webContents.executeJavaScript(`window.krytocode.keys.set('openrouter', 'test-key-not-real-0000')`);
    await refresh();
    await win.loadFile(indexHtml);

    const body = await win.webContents.executeJavaScript(`(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      await wait(2000);
      const box = document.querySelector('textarea');
      if (!box) return 'NO TEXTAREA: ' + document.body.innerText;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, 'hello there');
      box.dispatchEvent(new Event('input', { bubbles: true }));
      await wait(200);
      box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await wait(3000);
      return document.body.innerText;
    })()`);

    assert.deepEqual(calls.map((c) => c.slice(0, 2)), [['lmstudio', 'qwen/qwen3.5-9b'], ['openrouter', 'openrouter/free']], body);
    assert.equal(calls[0][2], 'http://127.0.0.1:1234/v1');
    assert.match(body, /ANSWER FROM FALLBACK/);
    // The reply says which model was picked, why it failed and who answered instead.
    assert.match(body, /You picked .*LM Studio.*, but it is overloaded or down, so .+ answered instead\./, body);
    // The conversation is saved as a file in the data folder, not in localStorage.
    const chatsDir = path.join(dataDir, 'chats');
    const saved = readdirSync(chatsDir).filter((f) => f.endsWith('.json')).map((f) => readFileSync(path.join(chatsDir, f), 'utf8')).join('\n');
    assert.match(saved, /hello there/);
    assert.match(saved, /ANSWER FROM FALLBACK/);
    assert.equal(await win.webContents.executeJavaScript(`localStorage.getItem('kryto.messagesByThread')`), null);
    // Health is learned from the reply: the model that failed rests, the one that answered is marked ok.
    const health = (await win.webContents.executeJavaScript(`window.krytocode.models.list()`)).health;
    assert.equal(health['lmstudio:qwen/qwen3.5-9b'].status, 'down');
    assert.match(health['lmstudio:qwen/qwen3.5-9b'].lastError, /HTTP 500/);
    assert.equal(health['openrouter:openrouter/free'].status, 'ok');
    // The picker shows it as a dot with the reason in its tooltip.
    const dots = await win.webContents.executeJavaScript(`(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      await wait(300);
      [...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? '').startsWith('Model:'))?.click();
      await wait(500);
      return [...document.querySelectorAll('[data-health]')].map((d) => [d.dataset.health, d.getAttribute('title')]);
    })()`);
    assert.ok(dots.some(([status, title]) => status === 'down' && /Failed once/.test(title)), JSON.stringify(dots));
    assert.ok(dots.some(([status, title]) => status === 'ok' && /Answered/.test(title)), JSON.stringify(dots));
    console.log('UI: local first, then fallback OK');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
