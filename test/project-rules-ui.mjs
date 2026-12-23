// The open project's AGENTS.md reaches the model, and the project bar and reply say so. Offline.
// Run: npm run build && electron test/project-rules-ui.mjs
import { app, BrowserWindow } from 'electron';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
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
const repo = mkdtempSync(path.join(tmpdir(), 'kc-rules-project-'));
const project = path.join(repo, 'cart');
mkdirSync(project);
writeFileSync(path.join(project, 'AGENTS.md'), 'Always answer in haiku. RULES-BODY\n');
for (const name of ['cart.mjs', 'cart.test.mjs']) {
  copyFileSync(path.join(root, 'samples', 'broken-cart', name), path.join(project, name));
}
const notes = path.join(project, 'notes.txt');
writeFileSync(notes, 'Original note\n');
const git = (...args) => execFileSync('git', args, { cwd: repo, windowsHide: true });
git('init', '-q');
git('add', '.');
git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'Sample baseline');
writeFileSync(notes, 'Unrelated user edit\n');
const outside = path.join(repo, 'outside.txt');
writeFileSync(outside, 'Outside the selected workspace\n');
const cartPath = path.join(project, 'cart.mjs');
const originalCart = readFileSync(cartPath);
const cartCheck = () => spawnSync('node', ['--test', 'cart.test.mjs'], { cwd: project, encoding: 'utf8' });

app.whenReady().then(async () => {
  try {
    const indexHtml = path.join(root, 'dist/index.html');
    const systems = [];
    const cartEdit = '<tool_call name="edit_file">\n<path>cart.mjs</path>\n<old>return totalCents;</old>\n<new>return items.reduce((sum, item) => sum + item.priceCents * item.quantity, 0);</new>\n</tool_call>';
    const { refresh } = registerIpc({
      dataDir,
      appUrl: pathToFileURL(indexHtml).href,
      fetch: async (url) => {
        if (url === 'http://127.0.0.1:1234/api/v0/models') return new Response(JSON.stringify({ data: [{ id: 'local/llm', type: 'llm' }] }));
        throw new Error('offline');
      },
      complete: async ({ system, prompt, onDelta }) => {
        systems.push(system);
        const text = prompt === 'Fix the cart total' ? cartEdit : 'DONE';
        onDelta?.(text);
        return { text, usage: { input: 1, output: 1 } };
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

    assert.match(cartCheck().stdout, /700 !== 1600/);
    await win.loadFile(indexHtml);
    await wait(`() => Boolean(document.querySelector('[aria-label="Add files and tools"]'))`);
    await run(`document.querySelector('[aria-label="Add files and tools"]').click()`);
    await wait(`() => [...document.querySelectorAll('button.menu-item')].some((b) => b.textContent.includes('Agent: Default'))`);
    await run(`[...document.querySelectorAll('button.menu-item')].find((b) => b.textContent.includes('Agent: Default')).click()`);
    await wait(`() => [...document.querySelectorAll('button.menu-item')].some((b) => b.firstElementChild?.firstElementChild?.textContent === 'Build')`);
    await run(`[...document.querySelectorAll('button.menu-item')].find((b) => b.firstElementChild?.firstElementChild?.textContent === 'Build').click()`);
    await wait(`() => Boolean(document.querySelector('[aria-label="Agent: Build"]'))`);
    await run(`(() => {
      const box = document.querySelector('textarea');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, 'Fix the cart total');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await pause();
    await run(`document.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
    const click = async (label, selector = 'button') => {
      const target = `[...document.querySelectorAll(${JSON.stringify(selector)})].find((b) => b.textContent.trim() === ${JSON.stringify(label)} && !b.disabled)`;
      await wait(`() => Boolean(${target})`);
      await run(`${target}.click()`);
    };
    await click('Allow this edit');
    const summary = '[aria-label="Edit summary"]';
    await wait(`() => /1 file changed.*Project check not run/s.test(document.querySelector('${summary}')?.innerText ?? '')`);
    const checkButton = () => click('Run project check', `${summary} button`);
    const setCheckCommand = (command) => run(`window.krytocode.verify.setCommand(${JSON.stringify(project)}, ${JSON.stringify(command)})`);
    await checkButton();
    await wait(`() => document.querySelector('${summary}')?.innerText.includes('No project check configured')`);
    await setCheckCommand('node -e "setTimeout(() => process.exit(7), 600)"');
    await checkButton();
    await wait(`() => {
      const strip = document.querySelector('${summary}');
      return strip?.innerText.includes('Running project check') && [...strip.querySelectorAll('button')].every((b) => b.disabled);
    }`);
    await wait(`() => document.querySelector('${summary}')?.innerText.includes('Project check failed')`);
    await setCheckCommand('node --test cart.test.mjs');
    await checkButton();
    await wait(`() => /1 file changed.*Project check passed/s.test(document.querySelector('${summary}')?.innerText ?? '')`);
    assert.equal(cartCheck().status, 0);
    await click('Review changes', `${summary} button`);
    await wait(`() => document.body.innerText.includes('1 line changed in cart.mjs') && document.body.innerText.includes('return items.reduce')`);
    await run(`document.querySelector('[aria-label="Close review"]').click()`);
    await click('Undo this edit', `${summary} button`);
    await wait(`() => document.querySelector('${summary}')?.innerText.trim() === 'Reverted'`);
    assert.deepEqual(readFileSync(cartPath), originalCart);
    assert.equal(readFileSync(notes, 'utf8'), 'Unrelated user edit\n');
    assert.equal(readFileSync(outside, 'utf8'), 'Outside the selected workspace\n');
    assert.match(cartCheck().stdout, /700 !== 1600/);
    await pause(800);
    await win.loadFile(indexHtml);
    await wait(`() => document.querySelector('${summary}')?.innerText.trim() === 'Reverted'`);
    assert.deepEqual(errors, []);
    console.log('broken cart desktop: failed before edit, passed in the strip, reviewed one file, and failed again after undo');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
