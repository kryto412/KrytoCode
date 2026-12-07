// The open project's AGENTS.md reaches the model, and the project bar and reply say so. Offline.
// Run: npm run build && electron test/project-rules-ui.mjs
import { app, BrowserWindow } from 'electron';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { registerIpc } from '../dist-electron/electron/ipc.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = mkdtempSync(path.join(tmpdir(), 'kc-rules-ui-'));
app.setPath('userData', dataDir);
process.env.USERPROFILE = dataDir;
process.env.LOCALAPPDATA = dataDir;
process.env.APPDATA = dataDir;
const project = mkdtempSync(path.join(tmpdir(), 'kc-rules-project-'));
writeFileSync(path.join(project, 'AGENTS.md'), 'Always answer in haiku. RULES-BODY\n');

app.whenReady().then(async () => {
  try {
    const indexHtml = path.join(root, 'dist/index.html');
    const systems = [];
    const { refresh } = registerIpc({
      dataDir,
      appUrl: pathToFileURL(indexHtml).href,
      fetch: async (url) => {
        if (url === 'http://127.0.0.1:1234/api/v0/models') return new Response(JSON.stringify({ data: [{ id: 'local/llm', type: 'llm' }] }));
        throw new Error('offline');
      },
      complete: async ({ system, onDelta }) => {
        systems.push(system);
        onDelta?.('DONE');
        return { text: 'DONE', usage: { input: 1, output: 1 } };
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
    const wait = (code, ms = 15_000) =>
      run(`new Promise((resolve, reject) => {
        const until = Date.now() + ${ms};
        const tick = () => { let v; try { v = (${code})(); } catch (e) {} if (v) return resolve(v); if (Date.now() > until) return reject(new Error('timed out: ' + ${JSON.stringify(code)} + ' :: ' + document.body.innerText.slice(0, 1200))); setTimeout(tick, 100); };
        tick();
      })`);
    const pause = (ms = 300) => new Promise((r) => setTimeout(r, ms));

    const direct = await run(`window.krytocode.rules.read(${JSON.stringify(project)})`);
    assert.deepEqual(direct.files.map((f) => f.name), ['AGENTS.md']);
    await assert.rejects(run(`window.krytocode.rules.read(42)`));

    await run(`localStorage.setItem('kryto.workspace', ${JSON.stringify(JSON.stringify(project))})`);
    await win.loadFile(indexHtml);
    await wait(`() => [...document.querySelectorAll('button')].some((b) => b.getAttribute('aria-label') === 'Project rules' || b.textContent.includes('AGENTS.md'))`);
    await pause(1500);
    await run(`(() => {
      const box = document.querySelector('textarea');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, 'hello there');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await pause();
    await run(`document.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
    await wait(`() => document.body.innerText.includes('Project rules: AGENTS.md')`);
    assert.equal(systems.length, 1);
    assert.match(systems[0], /<rules file="AGENTS.md">\nAlways answer in haiku. RULES-BODY\n<\/rules>/);
    if (process.env.SHOTS) {
      await pause(600);
      writeFileSync(path.join(process.env.SHOTS, 'project-rules.png'), (await win.webContents.capturePage()).toPNG());
    }
    assert.deepEqual(errors, []);
    console.log('project rules UI OK');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
