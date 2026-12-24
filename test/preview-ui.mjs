// The live preview and plain-words review in the real window. Offline.
// Run: npm run build && electron test/preview-ui.mjs   (SHOTS=<folder> also saves pictures)
import { app, BrowserWindow } from 'electron';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { registerIpc } from '../dist-electron/electron/ipc.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = mkdtempSync(path.join(tmpdir(), 'kc-preview-ui-'));
app.setPath('userData', dataDir);
for (const key of ['USERPROFILE', 'LOCALAPPDATA', 'APPDATA']) process.env[key] = dataDir;
const projects = mkdtempSync(path.join(tmpdir(), 'kc-preview-projects-'));
const project = (name, files) => {
  const dir = path.join(projects, name);
  mkdirSync(dir);
  for (const [file, text] of Object.entries(files)) writeFileSync(path.join(dir, file), text);
  return dir;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = (name, args) => `<tool_call name="${name}">\n${Object.entries(args).map(([k, v]) => `<${k}>${v}</${k}>`).join('\n')}\n</tool_call>`;
setTimeout(() => (console.log('preview UI: took too long'), app.exit(1)), 80_000);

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
    const explains = [];
    const { refresh } = registerIpc({
      dataDir,
      appUrl: pathToFileURL(indexHtml).href,
      fetch: async (url) => {
        if (url === 'http://127.0.0.1:1234/api/v0/models') return new Response(JSON.stringify({ data: [{ id: 'qwen/qwen3.5-9b', type: 'llm' }] }));
        if (url === 'https://api.kilo.ai/api/gateway/models') return new Response(JSON.stringify({ data: [{ id: 'kilo-auto/free', isFree: true, supported_parameters: ['tools'] }] }));
        throw new Error('offline');
      },
      complete: async ({ provider, prompt, system, onDelta }) => {
        let text = 'Done.';
        if (system?.includes('You explain code changes')) {
          explains.push({ provider, prompt });
          text = '1: The total is worked out again every time the page asks, so it follows the quantity.';
        } else if (prompt.startsWith('Fix the cart')) text = call('edit_file', { path: 'cart.mjs', old: 'return totalCents;', new: 'return items.reduce((sum, item) => sum + item.priceCents * item.quantity, 0);' });
        else if (prompt.startsWith('Say hello')) text = call('write_file', { path: 'title.txt', content: 'Hello again' }) + '\n' + call('write_file', { path: 'style.css', content: 'h1 { color: red }' });
        else if (prompt.startsWith('Make a page')) text = call('write_file', { path: 'index.html', content: '<h1>Fresh page</h1>' });
        onDelta?.(text);
        return { text, usage: { input: 1, output: 1 } };
      },
    });
    const win = new BrowserWindow({
      show: false,
      width: 1440,
      height: 900,
      useContentSize: true,
      webPreferences: { sandbox: true, contextIsolation: true, offscreen: true, preload: path.join(root, 'dist-electron/electron/preload.cjs') },
    });
    const errors = [];
    win.webContents.on('console-message', (event) => event.level === 'error' && event.frame === win.webContents.mainFrame && errors.push(event.message));
    const run = (code) => win.webContents.executeJavaScript(code);
    /** Runs code inside the shown page. A page that reloads at that moment never answers, so the question ends and `until` asks again. */
    const site = (code) => {
      const frame = win.webContents.mainFrame.frames[0];
      if (!frame) throw new Error('no page is shown');
      return Promise.race([frame.executeJavaScript(code), sleep(2_000).then(() => Promise.reject(new Error('the page did not answer')))]);
    };
    const until = async (check, label, ms = 15_000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        const value = await Promise.resolve().then(check).catch(() => false);
        if (value) return value;
        await sleep(50);
      }
      throw new Error(`Timed out: ${label}\n${(await run('document.body.innerText')).slice(-500)}`);
    };
    const wait = (code, label = code) => until(() => run(code), label);
    const click = async (label) => {
      const button = `[...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent).trim().startsWith(${JSON.stringify(label)}) && !b.disabled)`;
      await wait(`!!${button}`, `button "${label}"`);
      await run(`${button}.click()`);
    };
    const type = (text) => run(`(() => { const a = document.querySelector('main textarea'); a.focus(); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(a, ${JSON.stringify(text)}); a.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    const PANEL = `document.querySelector('[aria-label="Preview"][role="region"]')`;
    const panel = () => run(`${PANEL}?.innerText ?? ''`);
    const openProject = async (dir) => {
      await run(`localStorage.setItem('kryto.workspace', ${JSON.stringify(JSON.stringify(dir))}); localStorage.setItem('kryto.activeThread', 'null')`);
      await win.loadFile(indexHtml);
      await wait(`document.querySelector('main')?.innerText.includes('Runs on this computer')`, 'the home screen');
    };
    const shot = async (name) => {
      if (!process.env.SHOTS) return;
      await sleep(600);
      writeFileSync(path.join(process.env.SHOTS, `${name}.png`), (await win.webContents.capturePage()).toPNG());
    };
    const total = () => site(`document.querySelector('#total').textContent`);
    const notebooks = () => site(`document.querySelector('.count span').textContent`);
    const addNotebook = () => site(`document.querySelector('[aria-label="One notebook more"]').click()`);

    await win.loadFile(indexHtml);
    await refresh();
    await win.loadFile(indexHtml);
    await wait(`document.querySelector('main')?.innerText.includes('Runs on this computer')`, 'the home screen');

    await test('without a project there is no side panel to open', async () => {
      assert.equal(await run(`!!document.querySelector('[aria-label="Side panel"]')`), false);
    });
    await test('the sample opens with its shop beside the chat, and the fault can be seen', async () => {
      await click('Open the sample');
      await until(() => total().then((t) => t === '$7.00'), 'the shop page');
      assert.ok(await run(`document.activeElement === document.querySelector('main textarea')`), 'the cursor stays in the message box');
      await addNotebook();
      assert.equal(await total(), '$7.00', 'the sample is broken until it is fixed');
      assert.match(await site(`document.querySelector('#items').innerText`), /\$13\.50/);
      assert.equal(await run('document.documentElement.scrollWidth - innerWidth'), 0, 'the page scrolls sideways');
      const home = await run(`document.querySelector('main').innerText`);
      assert.doesNotMatch(home, /Open the sample/, 'the sample is not offered while it is open');
      assert.match(home, /Press Send/, 'the next step is named instead');
      await shot('1-sample');
    });
    await test('the message box controls never cover each other', async () => {
      for (const width of [1440, 1280, 1100]) {
        win.setContentSize(width, 800);
        await until(async () => Math.abs((await run('innerWidth')) - width) < 5, `a ${width}px window`); // Windows rounds it
        await sleep(150);
        const clash = await run(`(() => {
          const boxes = [...document.querySelectorAll('main .bezel button')].filter((b) => b.checkVisibility()).map((b) => ({ name: b.getAttribute('aria-label') ?? b.textContent, r: b.getBoundingClientRect() }));
          for (const a of boxes) for (const b of boxes) if (a !== b && a.r.left < b.r.right - 1 && b.r.left < a.r.right - 1 && a.r.top < b.r.bottom - 1 && b.r.top < a.r.bottom - 1) return a.name + ' covers ' + b.name;
          return '';
        })()`);
        assert.equal(clash, '', `at ${width}px`);
        assert.equal(await run('document.documentElement.scrollWidth - innerWidth'), 0, `sideways scroll at ${width}px`);
      }
      await shot('7-narrow');
      win.setContentSize(1440, 900);
    });
    await test('the shown page cannot reach the app', async () => {
      assert.equal(await site('typeof window.krytocode'), 'undefined');
      assert.equal(await site(`(() => { try { return typeof parent.krytocode; } catch (e) { return e.name; } })()`), 'SecurityError');
    });
    await test('after an allowed edit the page loads again by itself, fixed', async () => {
      await click('Send');
      await click('Allow');
      await wait(`!!document.querySelector('[aria-label="Edit summary"]')`, 'the reply to finish');
      // Three notebooks were in the cart, so two means it is a fresh page.
      await until(async () => (await notebooks()) === '2', 'the page to load again');
      assert.equal(await total(), '$11.50');
      await addNotebook();
      assert.equal(await total(), '$16.00');
      const label = `document.querySelector('[data-usage]')`;
      await wait(`!!${label}`, 'the model and token label');
      assert.ok((await run(`${label}.getBoundingClientRect().height`)) < 26, 'the label stays on one line');
      await shot('2-fixed');
    });
    await test('the review explains each part in plain words, with the model in use', async () => {
      await click('Review');
      await wait(`!!document.querySelector('[aria-label="Review changes"][role="region"]')`, 'the review');
      assert.equal(await run(`${PANEL}.checkVisibility()`), false, 'the preview makes room for the review');
      const picture = (side) => `document.querySelector('[aria-label="Review changes"][role="region"] img[alt="Your site ${side} the change"]')`;
      await wait(`${picture('before')}?.complete && ${picture('after')}?.complete`, 'the pictures of the shop');
      assert.ok(await run(`${picture('before')}.naturalWidth >= 700 && ${picture('before')}.src !== ${picture('after')}.src`), 'two different pictures');
      assert.equal(BrowserWindow.getAllWindows().length, 1, 'the windows that took them are gone');
      await click('Explain in plain words');
      await wait(`document.querySelector('[aria-label="Review changes"][role="region"]').innerText.includes('so it follows the quantity')`, 'the explanation');
      assert.deepEqual(explains.map((e) => e.provider), ['lmstudio']);
      assert.match(explains[0].prompt, /Part 1, cart\.mjs/);
      assert.equal(await run(`[...document.querySelectorAll('button')].some((b) => b.textContent.includes('Explain in plain words'))`), false);
      await shot('3-explained');
      await run(`document.querySelectorAll('[role=tab]')[1].click()`);
      await wait(`${PANEL}.checkVisibility()`, 'the preview again');
      assert.equal(await total(), '$16.00', 'the page was kept as it was');
      await run(`document.querySelectorAll('[role=tab]')[0].click()`);
      await wait(`document.querySelector('[aria-label="Review changes"][role="region"]')?.innerText.includes('so it follows the quantity')`, 'the saved explanation');
      await click('Undo it');
      await until(async () => (await notebooks()) === '2', 'the page to load again after the undo');
      await addNotebook();
      assert.equal(await total(), '$7.00', 'the old fault is back');
    });
    await test('an error in the page is shown and can be put in the message box', async () => {
      await openProject(project('errors', { 'index.html': '<h1>Broken</h1><script>startShop()</script>' }));
      assert.equal(await run(`!!${PANEL}`), false, 'the preview does not open by itself in a project');
      await click('Side panel');
      await wait(`${PANEL}.innerText.includes('startShop is not defined')`, 'the page error');
      await shot('4-page-error');
      await click('Ask for a fix');
      const draft = await run(`document.querySelector('main textarea').value`);
      assert.match(draft, /startShop is not defined/);
      writeFileSync(path.join(projects, 'errors', 'index.html'), '<h1>Working</h1><input id="name" /><script>document.querySelector("#name").focus()</script>');
      await wait(`!${PANEL}.innerText.includes('startShop')`, 'the message to go once the page works');
      await until(() => site('document.body.innerText').then((t) => t.includes('Working')), 'the working page');
      await sleep(200);
      assert.ok(await run(`document.activeElement === document.querySelector('main textarea')`), 'a page that takes the cursor when it loads does not interrupt typing');
    });
    const ran = path.join(projects, 'ran.txt');
    const serve = (headers) => `require('fs').writeFileSync(${JSON.stringify(ran)}, 'yes'); const s = require('http').createServer((q, r) => r.writeHead(200, ${JSON.stringify(headers)}).end('<h1>My app</h1>')); s.listen(0, '127.0.0.1', () => console.log('Local: http://127.0.0.1:' + s.address().port + '/'));`;
    const pkg = JSON.stringify({ scripts: { dev: 'node server.js' } });
    await test("a project's own command runs only after a click", async () => {
      await openProject(project('app', { 'package.json': pkg, 'server.js': serve({ 'content-type': 'text/html' }) }));
      await click('Side panel');
      await wait(`${PANEL}.innerText.includes('npm run dev')`, 'the command');
      await sleep(400);
      assert.ok(!existsSync(ran), 'nothing ran yet');
      await shot('5-command');
      await click('Start the preview');
      await until(() => site('document.body.innerText').then((t) => t.includes('My app')), 'the app');
      await click('Phone width');
      assert.equal(await run(`${PANEL}.querySelector('iframe').offsetWidth`), 390);
      const { url } = await run('window.krytocode.preview.state()');
      await click('Side panel');
      await until(() => fetch(url).then(() => false, () => true), 'the command to end when the preview closes');
    });
    await test("a project with its own command gets both pictures while its preview runs", async () => {
      const reads = `const s = require('http').createServer((q, r) => r.writeHead(200, { 'content-type': 'text/html' }).end('<h1>' + require('fs').readFileSync('title.txt') + '</h1>')); s.listen(0, '127.0.0.1', () => console.log('Local: http://127.0.0.1:' + s.address().port + '/'));`;
      await openProject(project('hello', { 'package.json': pkg, 'server.js': reads, 'title.txt': 'Hello' }));
      await click('Side panel');
      await click('Start the preview');
      await until(() => site('document.body.innerText').then((t) => t.includes('Hello')), 'the app');
      await type('Say hello');
      await click('Send');
      await click('Allow all edits');
      await click('Review');
      const src = (side) => `document.querySelector('[aria-label="Review changes"][role="region"] img[alt="Your site ${side} the change"]')?.src`;
      await wait(`!!${src('before')} && !!${src('after')}`, 'the pictures');
      assert.ok(await run(`${src('before')} !== ${src('after')}`));
      await click('Side panel');
      assert.equal(await run(`!!document.querySelector('.side-panel')`), false, 'one click closes the panel');
    });
    await test('a site that refuses to be shown says so', async () => {
      await openProject(project('refuses', { 'package.json': pkg, 'server.js': serve({ 'content-type': 'text/html', 'x-frame-options': 'DENY' }) }));
      await click('Side panel');
      await click('Start the preview');
      await wait(`${PANEL}.innerText.includes('This site cannot be shown here')`, 'the reason');
    });
    await test('a command that fails gives the reason', async () => {
      await openProject(project('fails', { 'package.json': pkg, 'server.js': `throw new Error('no database here')` }));
      await click('Side panel');
      await click('Start the preview');
      await wait(`${PANEL}.innerText.includes('no database here')`, 'the reason');
      assert.match(await panel(), /Your site did not start/);
      await shot('6-failed');
    });
    await test('a page the AI makes shows up without another click', async () => {
      await openProject(project('empty', { 'notes.txt': 'x' }));
      await click('Side panel');
      await wait(`${PANEL}.innerText.includes('There is no page to show yet')`, 'the empty state');
      await type('Make a page');
      await click('Send');
      await click('Allow');
      await until(() => site('document.body.innerText').then((t) => t.includes('Fresh page')), 'the new page');
    });
    await test('no errors in the app window', async () => assert.deepEqual(errors, []));
    console.log(failures.length ? `preview UI: ${failures.length} failed` : 'preview UI: ok');
    app.exit(failures.length ? 1 : 0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
