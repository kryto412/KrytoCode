// Automations in the real window: add a check, see it fail on schedule, get the fix message,
// and give the AI a scheduled task. Offline, with a clock the test moves.
// Run: npm run build && electron test/automations-ui.mjs   (SHOTS=<folder> also saves pictures)
import { app, BrowserWindow } from 'electron';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { registerIpc } from '../dist-electron/electron/ipc.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = mkdtempSync(path.join(tmpdir(), 'kc-automations-ui-'));
app.setPath('userData', dataDir);
for (const key of ['USERPROFILE', 'LOCALAPPDATA', 'APPDATA']) process.env[key] = dataDir;
const shop = path.join(dataDir, 'my-shop');
const other = path.join(dataDir, 'other-project');
mkdirSync(other);
execFileSync('git', ['init', '-q', '-b', 'main', shop]);
writeFileSync(path.join(shop, 'check.js'), "console.error('Error: the cart total is wrong'); process.exit(1);\n");
writeFileSync(path.join(shop, 'package.json'), JSON.stringify({ scripts: { test: 'node check.js' } }));
execFileSync('git', ['add', '-A'], { cwd: shop, stdio: 'ignore' });
execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'init'], { cwd: shop });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
setTimeout(() => (console.log('automations UI: took too long'), app.exit(1)), 80_000);

app.whenReady().then(async () => {
  const failures = [];
  const test = async (name, fn) => {
    try {
      await fn();
      console.log(`ok    ${name}`);
    } catch (error) {
      failures.push(name);
      console.log(`FAIL  ${name}\n      ${String(error?.message ?? error).split('\n').slice(0, 14).join('\n      ').slice(0, 900)}`);
    }
  };
  try {
    const indexHtml = path.join(root, 'dist/index.html');
    const asked = [];
    let ahead = 0;
    const { refresh } = registerIpc({
      dataDir,
      appUrl: pathToFileURL(indexHtml).href,
      automationTimer: { everyMs: 250, now: () => Date.now() + ahead },
      fetch: async (url) => {
        if (url === 'http://127.0.0.1:1234/api/v0/models') return new Response(JSON.stringify({ data: [{ id: 'qwen/qwen3.5-9b', type: 'llm' }] }));
        throw new Error('offline');
      },
      complete: async ({ provider, prompt, onDelta }) => {
        asked.push({ provider, prompt });
        onDelta?.('No broken links.');
        return { text: 'No broken links.', usage: { input: 1, output: 1 } };
      },
    });
    const win = new BrowserWindow({
      show: false,
      width: 1280,
      height: 800,
      useContentSize: true,
      webPreferences: { sandbox: true, contextIsolation: true, offscreen: true, preload: path.join(root, 'dist-electron/electron/preload.cjs') },
    });
    const errors = [];
    win.webContents.on('console-message', (event) => event.level === 'error' && errors.push(event.message));
    const run = (code) => win.webContents.executeJavaScript(code);
    const until = async (check, label, ms = 8_000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        const value = await Promise.resolve().then(check).catch(() => false);
        if (value) return value;
        await sleep(40);
      }
      throw new Error(`Timed out: ${label}\n${(await run('(document.querySelector("dialog[open]") ?? document.body).innerText')).slice(-600)}`);
    };
    const wait = (code, label = code) => until(() => run(code), label);
    const click = async (label, within = 'document') => {
      const button = `[...(${within}?.querySelectorAll('button') ?? [])].find((b) => (b.getAttribute('aria-label') ?? b.textContent).trim().startsWith(${JSON.stringify(label)}) && !b.disabled)`;
      await wait(`!!${button}`, `button "${label}"`);
      await run(`${button}.click()`);
    };
    const DIALOG = `document.querySelector('dialog[open][aria-label="Automations"]')`;
    const dialog = () => run(`${DIALOG}?.innerText ?? ''`);
    const fill = (selector, text) =>
      run(`(() => { const a = document.querySelector(${JSON.stringify(selector)}); const proto = a.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement; Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(a, ${JSON.stringify(text)}); a.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    const list = () => run('window.krytocode.automations.list()');
    const makeDue = async () => (ahead = Math.max(...(await list()).filter((a) => a.on).map((a) => a.nextRun)) - Date.now() + 1000);
    const shot = async (name) => {
      if (!process.env.SHOTS) return;
      await sleep(500);
      writeFileSync(path.join(process.env.SHOTS, `${name}.png`), (await win.webContents.capturePage()).toPNG());
    };
    const load = async (dir) => {
      await run(`localStorage.setItem('kryto.workspace', ${JSON.stringify(JSON.stringify(dir))})`);
      await win.loadFile(indexHtml);
      await wait(`document.querySelector('main')?.innerText.includes('Runs on this computer')`, 'the home screen');
      await run(`window.told = []; window.Notification = class { constructor(title, o) { window.told.push(title + ': ' + o.body); window.lastNote = this; } }; document.hasFocus = () => false; 0`);
    };

    await win.loadFile(indexHtml);
    await refresh();
    // The first screen saves its own starting values once it is up; a project set before that would be lost.
    await wait(`document.querySelector('main')?.innerText.includes('Runs on this computer')`, 'the first screen');
    await load(shop);

    await test('a check is added with the command that was found, and says when it runs', async () => {
      await click('Automations', `document.querySelector('nav[aria-label="Primary"]')`);
      await wait(`${DIALOG}?.querySelector('input[aria-label="Command"]')?.value === 'npm run test'`, 'the found command');
      assert.match(await dialog(), /my-shop/);
      assert.match(await dialog(), /while KrytoCode is open/);
      await shot('1-form');
      await click('Add automation', DIALOG);
      await until(async () => (await list()).length === 1, 'the automation');
      await until(async () => /Every day at 09:00/.test(await dialog()) && /Next run (today|tomorrow) at 09:00/.test(await dialog()), 'its row');
      const [saved] = await list();
      assert.deepEqual([saved.kind, saved.command, saved.workspaceDir], ['check', 'npm run test', shop]);
      await click('Close Automations');
    });

    await test('when it fails on schedule there is a notification, a mark and a reason', async () => {
      await makeDue();
      await until(async () => (await list())[0].last?.status === 'failed', 'the failing run');
      await wait('window.told.length > 0', 'a notification');
      assert.deepEqual(await run('window.told'), ['Project check failed: my-shop']);
      await wait(`document.querySelector('nav[aria-label="Primary"]').innerText.includes('Check failed')`, 'the mark in the sidebar');
      assert.equal(asked.length, 0, 'no AI ran');
      await run('window.lastNote.onclick()');
      await wait(`!!${DIALOG}`, 'the notification opens the list');
      await until(async () => /the cart total is wrong/.test(await dialog()), 'the reason');
      await shot('2-failed');
    });

    await test('"Ask for a fix" writes the message in the right project and sends nothing', async () => {
      await load(other);
      await fill('main textarea', 'my unsent words');
      await click('Automations', `document.querySelector('nav[aria-label="Primary"]')`);
      await click('Ask for a fix', DIALOG);
      await wait(`document.querySelector('main textarea').value.includes('the cart total is wrong')`, 'the message');
      const text = await run(`document.querySelector('main textarea').value`);
      assert.match(text, /npm run test/);
      assert.match(text, /my unsent words/, 'what was typed before is kept');
      assert.equal(await run(`JSON.parse(localStorage.getItem('kryto.workspace'))`), shop);
      assert.equal(await run(`!!document.querySelector('dialog[open]')`), false);
      await wait(`document.activeElement === document.querySelector('main textarea')`, 'the cursor in the message box');
      await sleep(200);
      assert.equal(asked.length, 0, 'nothing was sent');
      await shot('3-fix');
    });

    await test('while the app is in front, a message there replaces the notification', async () => {
      await run('window.told = []; document.hasFocus = () => true; 0');
      await makeDue();
      await click('See why');
      await wait(`!!${DIALOG}`, 'the list');
      assert.deepEqual(await run('window.told'), []);
      await click('Close Automations');
    });

    await test('it can be changed, turned off and deleted', async () => {
      await click('Automations', `document.querySelector('nav[aria-label="Primary"]')`);
      await click('Edit', DIALOG);
      await fill('dialog[open] input[type="time"]', '18:30');
      await click('Save changes', DIALOG);
      await until(async () => (await list())[0].schedule.time === '18:30', 'the new time');
      assert.equal((await list()).length, 1);
      await run(`${DIALOG}.querySelector('[role="switch"]').click()`);
      await until(async () => (await list())[0].on === false, 'off');
      await until(async () => /Off/.test(await dialog()), 'the row says so');
      await click('Delete', DIALOG);
      assert.equal((await list()).length, 1, 'it asks first');
      await click('Yes, delete', DIALOG);
      await until(async () => (await list()).length === 0, 'gone');
    });

    await test('an AI task says where the code goes, runs on a copy and its result opens', async () => {
      await wait(`!!${DIALOG}?.querySelector('input[aria-label="Command"]')`, 'the form for the first one');
      await run(`[...${DIALOG}.querySelectorAll('[role="radio"], input[type="radio"]')].at(-1).click()`);
      await wait(`!!${DIALOG}.querySelector('textarea')`, 'the task box');
      await fill('dialog[open] textarea', 'Look for broken links');
      assert.match(await dialog(), /stays on this computer/);
      assert.match(await dialog(), /last commit/);
      await shot('4-task');
      await click('Add automation', DIALOG);
      await click('Run now', DIALOG);
      await until(async () => /Ready for review/.test(await dialog()), 'the finished run');
      assert.deepEqual([...new Set(asked.map((a) => a.provider))], ['lmstudio']);
      await shot('5-task-done');
      await click('See result', DIALOG);
      await wait(`document.querySelector('dialog[open] aside')?.innerText.includes('No broken links.')`, 'the report');
      assert.ok(!existsSync(path.join(shop, '.kryto')), 'nothing is left in the project');
    });

    await test('no errors in the window, and nothing scrolls sideways', async () => {
      assert.deepEqual(errors, []);
      assert.equal(await run('document.documentElement.scrollWidth - innerWidth'), 0);
    });
    console.log(failures.length ? `automations UI: ${failures.length} failed` : 'automations UI: ok');
    app.exit(failures.length ? 1 : 0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
