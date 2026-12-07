// Settings > Plugins & Skills in the real window: folder skills reach chat only when switched on. Offline.
// Run: npm run build && electron test/plugins-skills.mjs
import { app, BrowserWindow } from 'electron';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { registerIpc } from '../dist-electron/electron/ipc.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = mkdtempSync(path.join(tmpdir(), 'kc-skills-'));
app.setPath('userData', dataDir);
process.env.USERPROFILE = dataDir; // so the real ~/.claude/skills is not read
process.env.LOCALAPPDATA = dataDir;
process.env.APPDATA = dataDir;

const skill = (name, description, body) => {
  mkdirSync(path.join(dataDir, 'skills', name), { recursive: true });
  writeFileSync(path.join(dataDir, 'skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n${body}\n`);
};
skill('zebra-deploy', 'Ship the zebra service', 'ZEBRA-BODY');
skill('quiet-notes', 'Write meeting notes', 'QUIET-BODY');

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

    // The backend only ever adds skills it scanned itself, and only the ones switched on.
    const got = await run(`(async () => {
      const a = window.krytocode.skills;
      const list = await a.list();
      const zebra = list.find((s) => s.name === 'zebra-deploy').id;
      const ask = (message, modes) => a.context(message, modes);
      return {
        size: list.find((s) => s.name === 'zebra-deploy').size,
        none: await ask('deploy the zebra', {}),
        off: await ask('deploy the zebra', { [zebra]: 'off' }),
        match: await ask('deploy the zebra', { [zebra]: 'auto' }),
        miss: await ask('hello', { [zebra]: 'auto' }),
        always: await ask('hello', { [zebra]: 'always' }),
        forged: await ask('hello', { 'C:/Windows/win.ini': 'always' }),
      };
    })()`);
    assert.ok(got.size > 0);
    for (const key of ['none', 'off', 'miss', 'forged']) assert.deepEqual(got[key], { text: '', names: [] }, key);
    for (const key of ['match', 'always']) {
      assert.deepEqual(got[key].names, ['zebra-deploy'], key);
      assert.match(got[key].text, /ZEBRA-BODY/);
    }

    await win.loadFile(indexHtml);
    const wait = (code, ms = 15_000) =>
      run(`new Promise((resolve, reject) => {
        const until = Date.now() + ${ms};
        const tick = () => { let v; try { v = (${code})(); } catch (e) {} if (v) return resolve(v); if (Date.now() > until) return reject(new Error('timed out: ' + ${JSON.stringify(code)} + ' :: ' + document.body.innerText.slice(0, 1200))); setTimeout(tick, 100); };
        tick();
      })`);
    const click = (test) => wait(`() => { const el = [...document.querySelectorAll('button')].find((b) => ${test}); if (el) el.click(); return !!el; }`);
    const pause = (ms = 300) => new Promise((r) => setTimeout(r, ms));
    const shot = async (name) => {
      await pause(600);
      writeFileSync(path.join(process.env.SHOTS ?? dataDir, name), (await win.webContents.capturePage()).toPNG());
    };
    const open = async () => {
      await click(`b.getAttribute('aria-label')?.startsWith('Account:')`);
      await click(`/settings/i.test(b.getAttribute('aria-label') || b.title || b.textContent)`);
      await click(`b.textContent.trim() === 'Plugins & Skills'`);
    };
    const radio = (name, mode) => `document.querySelector('fieldset[data-skill="${name}"] input[value="${mode}"]')`;
    const checked = (name, mode) => run(`${radio(name, mode)}.checked`);
    const choose = async (name, mode) => {
      await wait(`() => !!${radio(name, mode)}`);
      await run(`${radio(name, mode)}.click()`);
      await pause();
    };

    await open();
    await wait(`() => !!${radio('zebra-deploy', 'off')}`);
    assert.ok(await checked('zebra-deploy', 'off'), 'folder skills start off');
    assert.ok(await checked('systematic-debugging', 'auto'), 'built-ins start on auto');
    assert.equal(await run(`document.querySelectorAll('#settings-panel [role="switch"]').length`), 0);
    await choose('zebra-deploy', 'always');
    await shot('skills-tab.png');
    await wait(`() => /added to every message/.test(document.querySelector('#settings-panel').innerText)`);

    await click(`b.getAttribute('role') === 'tab' && b.textContent.trim() === 'MCP servers'`);
    await wait(`() => /Agent mode can use the tools/.test(document.querySelector('#settings-panel').innerText)`);
    assert.equal(await run(`document.querySelectorAll('#settings-panel [role="switch"]').length`), 0);
    await click(`b.textContent.trim() === 'Add MCP server'`);
    await pause();
    await run(`(() => {
      const set = (label, value) => {
        const input = document.querySelector('input[aria-label="' + label + '"]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      };
      set('MCP name', 'Mine');
      set('MCP command or URL', ${JSON.stringify(`node "${path.join(root, 'test', 'fixtures', 'mcp-server.mjs')}"`)});
    })()`);
    await pause();
    await click(`b.textContent.trim() === 'Add'`);
    await wait(`() => !!document.querySelector('button[aria-label="Remove Mine"]')`);
    // Test starts the server and lists its tools.
    await click(`b.textContent.trim() === 'Test'`);
    await wait(`() => /Connected · 3 tools: echo, add, fail/.test(document.querySelector('#settings-panel').innerText)`, 30_000);
    await shot('mcp-tab.png');
    await click(`b.getAttribute('aria-label') === 'Remove Mine'`);
    await wait(`() => !document.querySelector('button[aria-label="Remove Mine"]')`);

    // The choice survives a reload and reaches the model.
    await win.loadFile(indexHtml);
    await pause(2000);
    await run(`(() => {
      const box = document.querySelector('textarea');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, 'please debug this bug');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await pause();
    await run(`document.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
    await wait(`() => document.body.innerText.includes('Skills used: systematic-debugging, zebra-deploy')`);
    assert.equal(systems.length, 1);
    assert.match(systems[0], /ZEBRA-BODY/);
    assert.match(systems[0], /Debug systematically/);
    assert.doesNotMatch(systems[0], /QUIET-BODY/);
    await shot('reply-note.png');

    await open();
    await wait(`() => !!${radio('zebra-deploy', 'always')}`);
    assert.ok(await checked('zebra-deploy', 'always'));
    assert.deepEqual(errors, []);
    console.log('plugins and skills OK');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
