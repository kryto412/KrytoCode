// The real window: a fresh profile must pick LM Studio first, and fall back when it fails.
// Run: npm run build && electron test/ui-local.mjs
import { app, BrowserWindow, dialog } from 'electron';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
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
        if (provider === 'openrouter') throw new Error('OpenRouter returned HTTP 500. model crashed');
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
    const run = (code) => win.webContents.executeJavaScript(code);
    const waitFor = async (code) => {
      for (let attempt = 0; attempt < 120; attempt++) {
        const value = await run(code);
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      assert.fail(`Timed out: ${code}\n${await run('document.body.innerText')}`);
    };
    const click = async (label, selector = 'button') => {
      const button = `[...document.querySelectorAll(${JSON.stringify(selector)})].find((b) => b.textContent.trim() === ${JSON.stringify(label)} && !b.disabled)`;
      await waitFor(`Boolean(${button})`);
      await run(`${button}.click()`);
    };
    const hasStatus = (label) => `document.querySelector('[aria-label="Get started"] [role="status"]')?.textContent.includes(${JSON.stringify(label)})`;
    await waitFor(hasStatus('No model ready'));
    await click('Set up a model');
    await waitFor(`document.querySelector('dialog[open] [role="tab"][aria-selected="true"]')?.textContent.trim() === 'Providers'`);
    await run(`document.querySelector('dialog[open] button[aria-label="Close Settings"]').click()`);

    const workspace = `JSON.parse(localStorage.getItem('kryto.workspace') ?? 'null')`;
    await click('Open the sample');
    const firstSample = await waitFor(workspace);
    assert.equal(path.dirname(firstSample), path.join(dataDir, 'samples'));
    const checkCommand = async (folder) => (await run(`window.krytocode.verify.command(${JSON.stringify(folder)})`)).command;
    assert.equal(await checkCommand(firstSample), 'node --test cart.test.mjs');
    const source = readFileSync(path.join(root, 'samples/broken-cart/cart.mjs'));
    assert.deepEqual(readFileSync(path.join(firstSample, 'cart.mjs')), source);
    assert.deepEqual(readFileSync(path.join(firstSample, 'cart.test.mjs')), readFileSync(path.join(root, 'samples/broken-cart/cart.test.mjs')));
    await waitFor(`document.querySelector('textarea')?.value.includes('Fix the cart total')`);
    assert.equal(calls.length, 0, 'opening a sample does not send the prompt');
    appendFileSync(path.join(firstSample, 'cart.mjs'), '\n// My practice edit\n');
    await click('Get a fresh copy');
    const secondSample = await waitFor(`(() => { const selected = ${workspace}; return selected && selected !== ${JSON.stringify(firstSample)} && selected; })()`);
    assert.equal(await checkCommand(secondSample), 'node --test cart.test.mjs');
    assert.deepEqual(readFileSync(path.join(secondSample, 'cart.mjs')), source);
    assert.match(readFileSync(path.join(firstSample, 'cart.mjs'), 'utf8'), /My practice edit/);

    const ownFolder = mkdtempSync(path.join(tmpdir(), 'kc-welcome-folder-'));
    const showOpenDialog = dialog.showOpenDialog;
    let pickerCalls = 0;
    try {
      dialog.showOpenDialog = async (options) => {
        assert.deepEqual(options.properties, ['openDirectory']);
        pickerCalls++;
        return pickerCalls === 1 ? { canceled: false, filePaths: [ownFolder] } : { canceled: true, filePaths: [] };
      };
      await click('Open a folder');
      await waitFor(`${workspace} === ${JSON.stringify(ownFolder)}`);
      await click('Open a folder');
      await waitFor(`[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Open a folder' && !b.disabled)`);
      assert.equal(pickerCalls, 2);
      assert.equal(await run(workspace), ownFolder);
      assert.ok((await run(`JSON.parse(localStorage.getItem('kryto.recentProjects'))`)).includes(ownFolder));
    } finally {
      dialog.showOpenDialog = showOpenDialog;
    }
    await run(`localStorage.removeItem('kryto.workspace')`);
    await win.webContents.executeJavaScript(`window.krytocode.keys.set('openrouter', 'test-key-not-real-0000')`);
    await refresh();
    await win.loadFile(indexHtml);
    await waitFor(hasStatus('Runs on this computer'));
    const openModelPicker = () => run(`document.querySelector('button[aria-label^="Model:"]').click()`);
    await openModelPicker();
    await waitFor(`Boolean([...document.querySelectorAll('button.brand-row')].find(b => /Free \\(auto\\)/i.test(b.textContent)))`);
    await run(`[...document.querySelectorAll('button.brand-row')].find(b => /Free \\(auto\\)/i.test(b.textContent)).click()`);
    await waitFor(hasStatus('Runs online'));
    if (process.env.SHOTS) {
      const { writeFileSync } = await import('node:fs');
      writeFileSync(path.join(process.env.SHOTS, 'welcome-week2.png'), (await win.webContents.capturePage()).toPNG());
    }
    await openModelPicker();
    await waitFor(`Boolean([...document.querySelectorAll('button.brand-row')].find(b => /qwen3\\.5.9b/i.test(b.textContent)))`);
    await run(`[...document.querySelectorAll('button.brand-row')].find(b => /qwen3\\.5.9b/i.test(b.textContent)).click()`);
    await waitFor(hasStatus('Runs on this computer'));
    console.log('Welcome UI: model setup, isolated sample copies, folder selection and cancellation, local and cloud labels OK');

    const say = (text) => win.webContents.executeJavaScript(`(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      await wait(2000);
      const box = document.querySelector('textarea');
      if (!box) return 'NO TEXTAREA: ' + document.body.innerText;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, ${JSON.stringify(text)});
      box.dispatchEvent(new Event('input', { bubbles: true }));
      await wait(200);
      box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await wait(3000);
      return document.body.innerText;
    })()`);

    // A local model that fails shows its error. The message does not go to an online model on its own.
    const localBody = await say('hello there');
    assert.deepEqual(calls.map((c) => c.slice(0, 2)), [['lmstudio', 'qwen/qwen3.5-9b']], localBody);
    assert.equal(calls[0][2], 'http://127.0.0.1:1234/v1');
    assert.match(localBody, /LM Studio returned HTTP 500/);

    // Once the user picks an online model, a failure hands over to another free one.
    calls.length = 0;
    replies['https://api.kilo.ai/api/gateway/models'] = { data: [{ id: 'kilo-auto/free', isFree: true, supported_parameters: ['tools'] }] };
    await refresh();
    await openModelPicker();
    await waitFor(`Boolean([...document.querySelectorAll('button.brand-row')].find(b => /Free \\(auto\\)/i.test(b.textContent)))`);
    await run(`[...document.querySelectorAll('button.brand-row')].find(b => /Free \\(auto\\)/i.test(b.textContent)).click()`);
    const body = await say('hello again');
    assert.deepEqual(calls.map((c) => c.slice(0, 2)), [['openrouter', 'openrouter/free'], ['openrouter', 'a/one:free'], ['kilo', 'kilo-auto/free']], body);
    assert.match(body, /ANSWER FROM FALLBACK/);
    // The reply says which model was picked, why it failed and who answered instead.
    assert.match(body, /You picked .*OpenRouter.*, but it is overloaded or down, so .+ answered instead\./, body);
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
    assert.equal(health['openrouter:openrouter/free'].status, 'down');
    assert.equal(health['kilo:kilo-auto/free'].status, 'ok');
    // The picker keeps the resting model the user picked, with the reason in its tooltip. Other resting models are gone.
    const dots = await win.webContents.executeJavaScript(`(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      await wait(300);
      [...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? '').startsWith('Model:'))?.click();
      await wait(500);
      return [...document.querySelectorAll('.brand-row [data-health]')].map((d) => [d.dataset.health, d.getAttribute('title')]);
    })()`);
    const resting = dots.filter(([status]) => status === 'down');
    assert.equal(resting.length, 1, JSON.stringify(dots));
    assert.match(resting[0][1], /Failed once/);
    assert.ok(dots.some(([status, title]) => status === 'ok' && /Answered/.test(title)), JSON.stringify(dots));
    console.log('UI: a local model stays local, online ones fall back OK');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
