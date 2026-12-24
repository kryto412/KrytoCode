// The real window with a local model and online ones: records every provider the app contacts. Offline.
// Run: npm run build && electron test/stay-local-ui.mjs
import { app, BrowserWindow } from 'electron';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { registerIpc } from '../dist-electron/electron/ipc.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = mkdtempSync(path.join(tmpdir(), 'kc-stay-local-'));
app.setPath('userData', dataDir);
for (const key of ['USERPROFILE', 'LOCALAPPDATA', 'APPDATA']) process.env[key] = dataDir;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const failures = [];
  const test = async (name, fn) => {
    try {
      await fn();
      console.log(`ok    ${name}`);
    } catch (error) {
      failures.push(name);
      console.log(`FAIL  ${name}\n      ${String(error?.message ?? error).slice(0, 700).split('\n').join('\n      ')}`);
    }
  };
  try {
    const indexHtml = path.join(root, 'dist/index.html');
    const online = new Set(['https://api.kilo.ai/api/gateway/models']);
    let localUp = true;
    let localFails = false;
    let asked = [];
    const { refresh } = registerIpc({
      dataDir,
      appUrl: pathToFileURL(indexHtml).href,
      fetch: async (url) => {
        if (localUp && url === 'http://127.0.0.1:1234/api/v0/models') return new Response(JSON.stringify({ data: [{ id: 'qwen/qwen3.5-9b', type: 'llm' }] }));
        if (online.has(String(url))) return new Response(JSON.stringify({ data: [{ id: 'kilo-auto/free', isFree: true, supported_parameters: ['tools'] }, { id: 'nvidia/n:free', isFree: true, supported_parameters: ['tools'] }] }));
        throw new Error('offline');
      },
      complete: async ({ provider, onDelta }) => {
        asked.push(provider);
        if (provider === 'lmstudio' && localFails) throw new Error('Cannot reach LM Studio. Check that it is running and that you are online.');
        onDelta?.(`Answer from ${provider}.`);
        return { text: `Answer from ${provider}.`, usage: { input: 1, output: 1 } };
      },
    });
    const open = () => new BrowserWindow({ show: false, width: 1280, height: 800, webPreferences: { sandbox: true, contextIsolation: true, preload: path.join(root, 'dist-electron/electron/preload.cjs') } });
    const win = open();
    const runIn = (w) => (code) => w.webContents.executeJavaScript(code);
    const run = runIn(win);
    const wait = async (code, label = code, on = run) => {
      const end = Date.now() + 15_000;
      while (Date.now() < end) {
        if (await on(code).catch(() => false)) return;
        await sleep(50);
      }
      throw new Error(`Timed out: ${label}\n${(await on('document.body.innerText')).slice(0, 500)}`);
    };
    const click = async (label, scope = 'button') => {
      const button = `[...document.querySelectorAll(${JSON.stringify(scope)})].find((b) => (b.getAttribute('aria-label') ?? b.textContent).trim().startsWith(${JSON.stringify(label)}) && !b.disabled)`;
      await wait(`!!${button}`, `button "${label}"`);
      await run(`${button}.click()`);
    };
    const fill = (selector, text, on = run) => on(`(() => { const a = document.querySelector(${JSON.stringify(selector)}); a.focus(); Object.getOwnPropertyDescriptor(Object.getPrototypeOf(a), 'value').set.call(a, ${JSON.stringify(text)}); a.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    const send = async (text) => {
      asked = [];
      await fill('main textarea', text);
      await click('Send');
      await wait(`!document.querySelector('[aria-label="Stop generating"]') && document.querySelectorAll('[role=log] article').length > 1`, 'the reply');
      await sleep(200);
    };
    const load = async () => {
      await win.loadFile(indexHtml);
      await wait(`!!document.querySelector('main textarea')`);
      await sleep(300);
    };
    const status = () => run(`document.querySelector('main [role=status]').innerText`);

    await win.loadFile(indexHtml);
    await refresh();
    await load();

    await test('the local model is used although an online one is connected', async () => {
      await wait(`document.querySelector('main').innerText.includes('Runs on this computer')`);
      await send('Hello');
      assert.deepEqual(asked, ['lmstudio']);
    });
    await test('a planning agent stays local too', async () => {
      await click('New task');
      await click('Add files');
      await click('Agent:');
      await click('Plan', 'button.menu-item');
      await send('Plan this');
      assert.deepEqual(asked, ['lmstudio']);
    });
    await test('when the local model fails, the message is not sent online', async () => {
      localFails = true;
      await click('New task');
      await send('Secret one');
      assert.deepEqual([...new Set(asked)], ['lmstudio']);
      assert.match(await run(`document.querySelector('[role=log]').innerText`), /Cannot reach LM Studio/);
      await click('New task');
      assert.match(await status(), /qwen.* did not answer last time/);
      localFails = false;
    });
    await test('Side Chat and Quick Ask stay local', async () => {
      asked = [];
      await run(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, shiftKey: true }))`);
      await fill('[aria-label="Quick side question"]', 'Side');
      await click('Send side question');
      await wait(`document.body.innerText.includes('Answer from')`);
      const quick = open();
      await quick.loadFile(indexHtml, { query: { quickAsk: '1' } });
      const on = runIn(quick);
      await wait(`/qwen/.test(document.body.innerText)`, 'the local model in Quick Ask', on);
      quick.destroy();
      await click('Close Side Chat');
      assert.deepEqual(asked, ['lmstudio']);
    });
    await test('with the local model gone, the app asks instead of going online', async () => {
      localUp = false;
      await refresh();
      await load();
      await click('New task');
      assert.match(await status(), /local model is not running/);
      await send('Secret two');
      assert.deepEqual(asked, []);
      assert.match(await run(`document.querySelector('[role=log]').innerText`), /Nothing was sent/);
    });
    await test('an online model the user picks is used', async () => {
      await click('New task');
      await run(`localStorage.setItem('kryto.agents', JSON.stringify([{ ...JSON.parse(localStorage.getItem('kryto.agents'))[0], modelId: 'kilo:kilo-auto/free' }]))`);
      await load();
      await click('New task');
      assert.match(await status(), /Runs online/);
      await send('Go online');
      assert.deepEqual(asked, ['kilo']);
    });
    console.log(failures.length ? `stay local UI: ${failures.length} failed` : 'stay local UI: ok');
    app.exit(failures.length ? 1 : 0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
