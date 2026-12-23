// The basics in the real window: long project rules, attached files, following a reply, compaction, notifications. Offline.
// Run: npm run build && electron test/basics-ui.mjs
import { app, BrowserWindow } from 'electron';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { registerIpc } from '../dist-electron/electron/ipc.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = mkdtempSync(path.join(tmpdir(), 'kc-basics-ui-'));
app.setPath('userData', dataDir);
for (const key of ['USERPROFILE', 'LOCALAPPDATA', 'APPDATA']) process.env[key] = dataDir;
const project = mkdtempSync(path.join(tmpdir(), 'kc-basics-project-'));
for (const name of ['cart.mjs', 'cart.test.mjs']) copyFileSync(path.join(root, 'samples', 'broken-cart', name), path.join(project, name));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CHUNK = 'A line of a long streamed answer that wraps over the page.\n\n';
const EDIT = '<tool_call name="edit_file">\n<path>cart.mjs</path>\n<old>return totalCents;</old>\n<new>return 1;</new>\n</tool_call>';

app.whenReady().then(async () => {
  const failures = [];
  const test = async (name, fn) => {
    try {
      await fn();
      console.log(`ok    ${name}`);
    } catch (error) {
      failures.push(name);
      console.log(`FAIL  ${name}\n      ${String(error?.message ?? error).split('\n').slice(0, 6).join('\n      ').slice(0, 900)}`);
    }
  };
  try {
    const indexHtml = path.join(root, 'dist/index.html');
    const calls = [];
    const { refresh } = registerIpc({
      dataDir,
      appUrl: pathToFileURL(indexHtml).href,
      fetch: async (url) => {
        if (url === 'http://127.0.0.1:1234/api/v0/models') return new Response(JSON.stringify({ data: [{ id: 'local/llm', type: 'llm' }] }));
        throw new Error('offline');
      },
      complete: async ({ system, prompt, history, onDelta }) => {
        calls.push({ system, prompt, history });
        let text = 'Fine.';
        if (system.startsWith('Summarize')) text = 'SUMMARY';
        else if (prompt.startsWith('Stream')) {
          text = '';
          for (let i = 0; i < 60; i++) {
            text += CHUNK;
            onDelta?.(CHUNK);
            await sleep(35);
          }
          return { text, usage: { input: 1, output: 1 } };
        } else if (prompt.startsWith('Big')) text = `${'word '.repeat(5000)}TAIL-MARK`;
        else if (prompt.startsWith('Edit it')) text = EDIT;
        onDelta?.(text);
        return { text, usage: { input: 1, output: 1 } };
      },
    });
    const win = new BrowserWindow({
      show: false,
      width: 1200,
      height: 800,
      webPreferences: { sandbox: true, contextIsolation: true, offscreen: true, preload: path.join(root, 'dist-electron/electron/preload.cjs') },
    });
    const run = (code) => win.webContents.executeJavaScript(code);
    const wait = async (code, label = code, ms = 8000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        const value = await run(code).catch(() => false);
        if (value) return value;
        await sleep(60);
      }
      throw new Error(`Timed out: ${label}\n${(await run('document.body.innerText')).slice(-500)}`);
    };
    const load = async () => {
      await win.loadFile(indexHtml);
      await wait(`!!document.querySelector('main textarea')`);
      // Records notifications instead of showing them; the hidden test window never has focus.
      await run(`window.__notes = []; window.Notification = class { constructor(title, o) { window.__notes.push({ title, body: o?.body ?? '', silent: o?.silent }); } close() {} }; document.hasFocus = () => false; true`);
    };
    const type = (text) =>
      run(`(() => { const a = document.querySelector('main textarea'); a.focus(); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(a, ${JSON.stringify(text)}); a.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    const idle = () => wait(`!document.querySelector('[aria-label="Stop"], [aria-label="Stop reply"]') && !document.querySelector('[role=log]').innerText.includes('Working…')`, 'the reply to finish', 12_000);
    const start = async (text) => {
      await type(text);
      await wait(`!document.querySelector('[aria-label="Send"]').disabled`);
      const before = calls.length;
      await run(`document.querySelector('[aria-label="Send"]').click()`);
      return before;
    };
    const send = async (text) => {
      const before = await start(text);
      for (let i = 0; i < 60 && calls.length === before; i++) await sleep(50);
      await idle();
      return calls.slice(before);
    };
    const click = async (label, scope = 'button') => {
      const button = `[...document.querySelectorAll(${JSON.stringify(scope)})].find((b) => b.textContent.trim().startsWith(${JSON.stringify(label)}) && !b.disabled)`;
      await wait(`!!${button}`, `button ${label}`);
      await run(`${button}.click()`);
    };
    const newChat = () => run(`[...document.querySelectorAll('aside button')].find((b) => b.textContent.trim() === 'New task').click()`);
    const attach = (name, text) =>
      run(`(() => { const d = new DataTransfer(); d.items.add(new File([${JSON.stringify(text)}], ${JSON.stringify(name)})); const i = document.querySelector('main input[type=file]'); i.files = d.files; i.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    const gap = `(() => { const e = document.querySelector('[role=log]'); return Math.round(e.scrollHeight - e.scrollTop - e.clientHeight); })()`;

    await load();
    await refresh();

    await test('an attached file reaches the model, now and in later turns', async () => {
      await attach('notes.txt', 'FILE-BODY-123');
      await wait(`document.querySelector('main').innerText.includes('notes.txt')`);
      const [first] = await send('Summarise the file');
      assert.match(first.prompt, /FILE-BODY-123/);
      const [second] = await send('And again');
      assert.match(JSON.stringify(second.history), /FILE-BODY-123/);
      const shown = await run(`document.querySelector('[role=log]').innerText`);
      assert.ok(shown.includes('notes.txt'), 'the chat names the file');
      assert.ok(!shown.includes('FILE-BODY-123'), 'the chat does not print the whole file');
    });

    await test('the chat follows a reply as it arrives', async () => {
      await newChat();
      await start('Stream a long answer');
      await sleep(1100);
      const distance = await run(gap);
      await idle();
      assert.ok(distance < 90, `${distance}px behind while streaming`);
      assert.ok((await run(gap)) < 90, 'at the end when done');
    });

    await test('scrolling up during a reply is left alone', async () => {
      await start('Stream another');
      await sleep(900);
      await run(`document.querySelector('[role=log]').scrollTop = 40`);
      await sleep(700);
      const top = await run(`document.querySelector('[role=log]').scrollTop`);
      await idle();
      assert.ok(top < 90, `was moved to ${top}`);
    });

    await test('compaction reads all older turns and can be undone', async () => {
      await newChat();
      await send('Big answer');
      await send('Second');
      const before = calls.length;
      await run(`document.querySelector('[aria-label="Add files and tools"]').click()`);
      await click('Usage and limits');
      await click('Compact Older Turns');
      await wait(`document.querySelector('[role=log]').innerText.includes('SUMMARY')`);
      assert.match(calls.slice(before).map((c) => c.prompt).join(''), /TAIL-MARK/);
      await click('Undo', 'header button');
      await wait(`document.querySelector('[role=log]').innerText.includes('TAIL-MARK')`);
    });

    await test('a finished reply sends a notification, unless switched off', async () => {
      await newChat();
      await run('window.__notes.length = 0');
      await send('Hello');
      await sleep(150);
      assert.equal((await run('window.__notes')).length, 1);
      await run(`(() => { const p = JSON.parse(localStorage.getItem('kryto.prefs') ?? 'null') ?? {}; localStorage.setItem('kryto.prefs', JSON.stringify({ ...p, flags: { ...p.flags, 'notify.done': false } })); })()`);
      await load();
      await send('Hello again');
      await sleep(150);
      assert.equal((await run('window.__notes')).length, 0);
    });

    await test('settings offer nothing that does nothing', async () => {
      await run(`window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true }))`);
      await wait(`!!document.querySelector('dialog[open]')`);
      const text = await run(`document.querySelector('dialog[open]').innerText`);
      await run(`document.querySelector('dialog[open] button[aria-label="Close Settings"]').click()`);
      assert.doesNotMatch(text, /Knowledge Work|not active yet|Artifacts|Open at login/);
    });

    await test('long project rules reach the model in full, and an approval sends a notification', async () => {
      writeFileSync(path.join(project, 'CLAUDE.md'), `# Rules\n${'Keep functions small and tested. '.repeat(600)}\nRULES-END`);
      await run(`localStorage.setItem('kryto.workspace', ${JSON.stringify(JSON.stringify(project))})`);
      await load();
      await newChat();
      await start('Edit it');
      await wait(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Allow this edit')`, 'the approval card');
      assert.match(calls.at(-1).system, /RULES-END/);
      const notes = await run('window.__notes');
      assert.match(JSON.stringify(notes), /cart\.mjs/);
    });

    console.log(failures.length ? `basics UI: ${failures.length} failed` : 'basics UI: ok');
    app.exit(failures.length ? 1 : 0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
