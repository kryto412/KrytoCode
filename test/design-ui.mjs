// The redesigned screens in the real window: home, steps, approvals, the review panel and project groups. Offline.
// Run: npm run build && electron test/design-ui.mjs   (SHOTS=<folder> also saves pictures)
import { app, BrowserWindow } from 'electron';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { registerIpc } from '../dist-electron/electron/ipc.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = mkdtempSync(path.join(tmpdir(), 'kc-design-ui-'));
app.setPath('userData', dataDir);
for (const key of ['USERPROFILE', 'LOCALAPPDATA', 'APPDATA']) process.env[key] = dataDir;
const projects = mkdtempSync(path.join(tmpdir(), 'kc-design-projects-'));
const makeProject = (name) => {
  const dir = path.join(projects, name);
  mkdirSync(dir);
  for (const file of ['cart.mjs', 'cart.test.mjs']) copyFileSync(path.join(root, 'samples', 'broken-cart', file), path.join(dir, file));
  return dir;
};
const cartDir = makeProject('broken-cart');
const siteDir = makeProject('portfolio-site');
const cart = path.join(cartDir, 'cart.mjs');
const original = readFileSync(cart, 'utf8');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = (name, args) => `<tool_call name="${name}">\n${Object.entries(args).map(([k, v]) => `<${k}>${v}</${k}>`).join('\n')}\n</tool_call>`;
const FIX = call('edit_file', { path: 'cart.mjs', old: 'return totalCents;', new: 'return items.reduce((sum, item) => sum + item.priceCents * item.quantity, 0);' });

setTimeout(() => (console.log('design UI: took too long'), app.exit(1)), 80_000);

const PARTS = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join('\n');

app.whenReady().then(async () => {
  const failures = [];
  const test = async (name, fn) => {
    try {
      await fn();
      console.log(`ok    ${name}`);
    } catch (error) {
      failures.push(name);
      console.log(`FAIL  ${name}\n      ${String(error?.message ?? error).split('\n').slice(0, 8).join('\n      ').slice(0, 900)}`);
    }
  };
  try {
    const indexHtml = path.join(root, 'dist/index.html');
    let edits = 0;
    const { refresh } = registerIpc({
      dataDir,
      appUrl: pathToFileURL(indexHtml).href,
      fetch: async (url) => {
        if (url === 'http://127.0.0.1:1234/api/v0/models') return new Response(JSON.stringify({ data: [{ id: 'qwen/qwen3.5-9b', type: 'llm' }] }));
        throw new Error('offline');
      },
      complete: async ({ prompt, onDelta }) => {
        let text = 'All done.';
        if (prompt.startsWith('Fix the total')) text = `${call('read_file', { path: 'cart.mjs' })}\n${call('read_file', { path: 'cart.test.mjs' })}`;
        else if (prompt.includes('<tool_result name="read_file"')) text = `The total is worked out once, when the cart is created.\n\n${FIX}`;
        else if (prompt.startsWith('Two notes')) text = call('write_file', { path: `note-${++edits}.txt`, content: 'one' });
        else if (prompt.includes('<tool_result name="write_file"') && edits === 1) text = call('write_file', { path: `note-${++edits}.txt`, content: 'two' });
        else if (prompt.startsWith('Both ends')) text = call('write_file', { path: 'parts.txt', content: PARTS.replace('line 1\n', 'first\n').replace('line 20', 'last') });
        else if (prompt.startsWith('Slow')) await sleep(1500);
        else if (prompt.startsWith('Leave a mark')) text = call('write_file', { path: 'mark.txt', content: 'here' });
        else if (prompt.includes('<tool_result name="edit_file"')) text = 'The cart now works out its total each time it is asked, so changing a quantity changes the total.';
        onDelta?.(text);
        return { text, usage: { input: 1, output: 1 } };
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
    const wait = async (code, label = code, ms = 25_000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        const value = await run(code).catch(() => false);
        if (value) return value;
        await sleep(50);
      }
      throw new Error(`Timed out: ${label}\n${(await run('document.body.innerText')).slice(-600)}`);
    };
    const click = async (label, scope = 'button') => {
      const button = `[...document.querySelectorAll(${JSON.stringify(scope)})].find((b) => b.textContent.trim().startsWith(${JSON.stringify(label)}) && !b.disabled)`;
      await wait(`!!${button}`, `button "${label}"`);
      await run(`${button}.click()`);
    };
    const type = (text) => run(`(() => { const a = document.querySelector('main textarea'); a.focus(); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(a, ${JSON.stringify(text)}); a.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    const send = async (text) => {
      await type(text);
      const button = `document.querySelector('[aria-label="Send"], [aria-label="Queue or send message"]')`;
      await wait(`${button} && !${button}.disabled`, 'the send button');
      await run(`${button}.click()`);
    };
    const log = () => run(`document.querySelector('[role=log]').innerText`);
    const idle = () => wait(`!document.querySelector('[aria-label="Stop generating"]') && !document.querySelector('[role=log]').innerText.includes('Working…')`, 'the reply to finish');
    const load = async (workspace) => {
      if (workspace) await run(`localStorage.setItem('kryto.workspace', ${JSON.stringify(JSON.stringify(workspace))})`);
      await win.loadFile(indexHtml);
      await wait(`!!document.querySelector('main textarea')`);
      await wait(`/qwen/.test(document.querySelector('main [aria-label^="Model:"]')?.innerText)`, 'the model');
    };
    const shot = async (name) => {
      if (!process.env.SHOTS) return;
      await sleep(500);
      writeFileSync(path.join(process.env.SHOTS, `${name}.png`), (await win.webContents.capturePage()).toPNG());
    };
    const PANEL = `document.querySelector('[aria-label="Review changes"][role="region"]')`;
    const SUMMARY = `document.querySelector('[aria-label="Edit summary"]')`;
    const REVIEW = '[aria-label="Edit summary"] button';
    const noSideScroll = async () => assert.equal(await run('document.documentElement.scrollWidth - innerWidth'), 0, 'the page scrolls sideways');

    await win.loadFile(indexHtml);
    await refresh();
    // The first screen saves its own starting values once it is up; a project set before that would be lost.
    await wait(`document.querySelector('main')?.innerText.includes('Runs on this computer')`, 'the first screen');
    await load(cartDir);

    await test('home asks one question and says where the model runs', async () => {
      const text = await run(`document.querySelector('main').innerText`);
      assert.match(text, /What should we build in\s+broken-cart\s*\?/);
      assert.match(text, /Runs on this computer\. Free/);
      assert.ok(!(await run(`!!document.querySelector('[aria-label="Mode"]')`)), 'no Automation tab that does nothing');
      assert.match(text, /Open the sample/);
      const box = await run(`document.querySelector('main .bezel').getBoundingClientRect().toJSON()`);
      assert.ok(Math.abs(box.top + box.height / 2 - 400) < 120, `the message box is in the middle of the window, not at ${Math.round(box.top)}`);
      assert.match(await run(`document.querySelector('[aria-label^="Permission"]').innerText`), /Asks first/);
      const bar = await run(`[...document.querySelectorAll('main .bezel button')].filter((b) => b.checkVisibility()).length`);
      assert.ok(bar <= 5, `${bar} buttons in the message box`);
      await run(`document.querySelector('[aria-label="Add files and tools"]').click()`);
      await click('Usage and limits', 'button.menu-item');
      await wait(`document.querySelector('main .bezel').innerText.includes('Back')`, 'the usage page of the menu');
      await click('Back', 'button.menu-item');
      await wait(`[...document.querySelectorAll('button.menu-item')].some((b) => b.textContent.includes('Speak instead of typing'))`, 'voice in the menu');
      await run(`document.body.click(); document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
      await wait(`!document.querySelector('main button.menu-item')`, 'Escape to close the menu after Back');
      await shot('1-first-visit');
    });

    await test('an edit asks in the chat, in plain words, and typing cannot approve it', async () => {
      await send('Fix the total');
      await wait(`/Edit cart\\.mjs\\?\\s*\\+1\\s*-1/.test(document.querySelector('[role=log]').innerText)`, 'the request in the chat');
      assert.match(await log(), /Read cart\.mjs and cart\.test\.mjs/);
      assert.ok(await run(`!!document.querySelector('aside [aria-label="Your turn"]')`), 'the task list marks your turn');
      assert.equal(await run('document.activeElement.tagName'), 'TEXTAREA', 'the cursor stays in the message box');
      await run(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }))`);
      await sleep(400);
      assert.equal(readFileSync(cart, 'utf8'), original, 'the file is untouched');
      await shot('2-chat');
      await click('Allow');
      await idle();
      assert.match(await log(), /Changed cart\.mjs/);
      assert.equal(await run(`document.querySelector('[role=log] h2').textContent`), 'Fix the total', 'the request is shown');
      assert.doesNotMatch(await log(), /edit_file|read_file/);
    });

    await test('the review opens beside the chat and explains the change', async () => {
      assert.match(await run(`${SUMMARY}.innerText`), /1 file changed\s+\+1\s+-1[\s\S]*cart\.mjs/, 'which file, and how much');
      const [mine, answer] = await run(`['h2.request', '.md'].map((q) => document.querySelector('[role=log] ' + q).getBoundingClientRect()).map((r) => [r.left, r.right])`);
      assert.ok(mine[0] > answer[0] + 100, 'what you asked sits on the right');
      await click('Review', REVIEW);
      await wait(`!!${PANEL}`, 'the review panel');
      assert.equal(await run(`(() => { const log = document.querySelector('[role=log]'); return log.scrollWidth - log.clientWidth; })()`), 0, 'the chat beside the panel does not scroll sideways');
      const text = await run(`${PANEL}.innerText`);
      assert.match(text, /1 line changed in cart\.mjs/);
      assert.match(text, /works out its total each time it is asked/);
      assert.match(text, /items\.reduce/);
      assert.ok(await run(`${PANEL}.querySelectorAll('[data-tok]').length > 3`), 'the code is coloured');
      assert.ok(!(await run(`!!document.querySelector('dialog[open]')`)), 'not a pop-up');
      const [chat, panel] = await run(`[document.querySelector('main textarea'), ${PANEL}].map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)]; })`);
      assert.ok(chat[1] <= panel[0], `the chat (${chat}) and the panel (${panel}) do not overlap`);
      await noSideScroll();
      await shot('3-review');
    });

    await test('the review works in a narrow window', async () => {
      win.setContentSize(820, 700);
      await sleep(400);
      await noSideScroll();
      assert.ok(await run(`(() => { const r = ${PANEL}.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.width > 380; })()`));
      await shot('4-review-narrow');
      win.setContentSize(1280, 800);
      await sleep(300);
    });

    await test('keeping a change clears it from your turn', async () => {
      await click('Keep the change');
      await wait(`!${PANEL}`, 'the panel to close');
      assert.match(await run(`document.querySelector('[aria-label="Edit summary"]').innerText`), /Kept/);
      assert.ok(!(await run(`!!document.querySelector('aside [aria-label="Your turn"]')`)));
      await click('New task', 'aside button');
      assert.match(await run(`document.querySelector('aside section').innerText`), /broken-cart\s+Fix the total\s+now/, 'the task sits under its project, with its age');
    });

    await test('Search finds a task by what was said in it, and the side panel opens its changes', async () => {
      const key = (key) => run(`window.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, ctrlKey: true }))`);
      await key('k');
      await wait(`!!document.querySelector('dialog[open] input[type=search]')`, 'Search');
      const all = await run(`document.querySelector('dialog[open]').innerText`);
      for (const name of ['Fix the total', 'Side Chat', 'Background tasks', 'Automations']) assert.ok(all.includes(name), name);
      await run(`(() => { const a = document.querySelector('dialog[open] input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(a, 'works out its total'); a.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await wait(`document.querySelectorAll('dialog[open] li button').length === 1`, 'only the task that says it');
      await click('Fix the total', 'dialog[open] button');
      await wait(`document.querySelector('[role=log]').innerText.includes('Changed cart.mjs')`, 'the task');
      const side = `document.querySelector('header [aria-label="Side panel"]')`;
      await run(`${side}.click()`);
      await wait(`!!${PANEL}`, 'the changes');
      await click('Preview', '[role=tab]');
      await wait(`!${PANEL} && !!document.querySelector('[role=region][aria-label="Preview"]')`, 'the preview in the same panel');
      await click('Changes', '[role=tab]');
      await wait(`!!${PANEL}`, 'the changes again');
      await run(`${side}.click()`);
      await wait(`!document.querySelector('.side-panel')`, 'the panel to close');
      await key('n');
      await wait(`document.querySelector('main').innerText.includes('Explain how this project works')`, 'the home screen after Ctrl+N');
    });

    await test('undo in the review puts the file back', async () => {
      writeFileSync(cart, original);
      await send('Fix the total again');
      await click('Allow');
      await idle();
      await click('New task', 'aside button');
      await wait(`!!document.querySelector('aside [aria-label="Your turn"]')`, 'the mark on the task that waits');
      await shot('5-home');
      await click('Fix the total again', 'aside button');
      await click('Review', REVIEW);
      await wait(`!!${PANEL}`, 'the review');
      await click('Undo it');
      await wait(`!${PANEL}`, 'the panel to close');
      assert.equal(readFileSync(cart, 'utf8'), original);
    });

    await test('a part left out of a change goes back, and the rest stays', async () => {
      const file = path.join(cartDir, 'parts.txt');
      writeFileSync(file, PARTS);
      await click('New task', 'aside button');
      await send('Both ends');
      await click('Allow');
      await idle();
      assert.match(await run(`${SUMMARY}.innerText`), /\+2\s+-2/);
      await click('Review', REVIEW);
      await wait(`!!${PANEL}`, 'the review panel');
      assert.match(await run(`${PANEL}.innerText`), /2 lines changed in parts\.txt/);
      await click('Leave this part out');
      await click('Keep the rest');
      await wait(`!${PANEL}`, 'the panel to close');
      assert.equal(readFileSync(file, 'utf8').trimEnd(), PARTS.replace('line 20', 'last'));
      assert.match(await run(`${SUMMARY}.innerText`), /\+1\s+-1\s+Kept/, 'the counts follow what was kept');
    });

    await test('allowing all edits lasts for one reply only', async () => {
      await click('New task', 'aside button');
      await send('Two notes');
      await click('Allow all edits');
      await idle();
      assert.ok(existsSync(path.join(cartDir, 'note-1.txt')) && existsSync(path.join(cartDir, 'note-2.txt')));
      edits = 5;
      await send('Two notes again');
      await wait(`document.querySelector('[role=log]').innerText.includes('Create note-6.txt?')`, 'the next reply to ask again');
      await click("Don't allow");
      await idle();
      assert.ok(!existsSync(path.join(cartDir, 'note-6.txt')));
      assert.match(await log(), /You did not allow the change to note-6\.txt/);
    });

    await test('tasks are grouped by project, and opening one opens its project', async () => {
      await load(cartDir);
      await click('New task', 'aside button');
      await run(`document.querySelector('[aria-label="Project"]').click()`);
      // The folder picker is a system window, so the project is chosen from the recent list.
      await run(`localStorage.setItem('kryto.recentProjects', ${JSON.stringify(JSON.stringify([siteDir, cartDir]))})`);
      await load();
      await click('New task', 'aside button');
      await run(`document.querySelector('[aria-label="Project"]').click()`);
      await click('portfolio-site', 'button.menu-item');
      await send('Hello from the site');
      await idle();
      const groups = await run(`[...document.querySelectorAll('aside section')].map((s) => s.getAttribute('aria-label'))`);
      assert.deepEqual([...groups].sort(), ['broken-cart', 'portfolio-site']);
      await click('Two notes', 'aside button');
      await wait(`JSON.parse(localStorage.getItem('kryto.workspace')) === ${JSON.stringify(cartDir)}`, 'the project to switch');
    });

    await test('a waiting message still runs in its own project', async () => {
      await send('Slow one');
      await sleep(200);
      await send('Leave a mark');
      await click('Hello from the site', 'aside button');
      await wait(`JSON.parse(localStorage.getItem('kryto.workspace')) === ${JSON.stringify(siteDir)}`);
      await wait(`document.querySelector('main').innerText.includes('Create mark.txt?')`, 'the request, shown while another task is open');
      await click('Allow');
      await wait(`!document.querySelector('aside [aria-label="Working"]')`, 'the other task to finish');
      await sleep(300);
      assert.ok(existsSync(path.join(cartDir, 'mark.txt')), 'written in broken-cart');
      assert.ok(!existsSync(path.join(siteDir, 'mark.txt')), 'not written in portfolio-site');
    });

    await test('settings hold only what works', async () => {
      await run(`window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true }))`);
      await wait(`!!document.querySelector('dialog[open]')`);
      const tabs = await run(`[...document.querySelectorAll('dialog[open] [role=tab]')].map((t) => t.textContent.trim())`);
      await shot('6-settings');
      await run(`document.querySelector('dialog[open] button[aria-label="Close Settings"]').click()`);
      assert.ok(tabs.includes('General') && !tabs.includes('Application') && !tabs.includes('Artifacts'), tabs.join());
    });

    if (process.env.SHOTS) {
      await run(`localStorage.setItem('kryto.prefs', JSON.stringify({ ...JSON.parse(localStorage.getItem('kryto.prefs') ?? '{}'), theme: 'quiet-light' }))`);
      await load();
      await click('New task', 'aside button');
      await shot('7-home-light');
    }
    await test('on a Mac nothing sits under the round window buttons', async () => {
      win.webContents.setUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome Electron');
      await load();
      const left = (selector) => run(`document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().left`);
      assert.ok((await left('aside .app-drag span')) >= 80, 'the logo beside the open sidebar');
      await run(`document.querySelector('[aria-label="Close sidebar"]').click()`);
      await wait(`!!document.querySelector('[aria-label="Open sidebar"]')`);
      assert.ok((await left('[aria-label="Open sidebar"]')) >= 76, 'the button that opens it again');
    });
    await test('no errors in the window', async () => assert.deepEqual(errors, []));
    console.log(failures.length ? `design UI: ${failures.length} failed` : 'design UI: ok');
    app.exit(failures.length ? 1 : 0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
