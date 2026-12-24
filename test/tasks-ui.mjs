// The task board in the real window: start two background tasks through the UI, watch them
// finish in their own worktrees, then merge one from the board. Stubbed model, throwaway repo.
// Run: npm run build && electron test/tasks-ui.mjs   (set SHOT=file.png to save a screenshot)
import { app, BrowserWindow } from 'electron';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { registerIpc } from '../dist-electron/electron/ipc.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = mkdtempSync(path.join(tmpdir(), 'kc-tasks-ui-'));
app.setPath('userData', dataDir);
process.env.USERPROFILE = dataDir;
process.env.LOCALAPPDATA = dataDir;
process.env.APPDATA = dataDir;

const repo = path.join(dataDir, 'project');
const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
execFileSync('git', ['init', '-q', '-b', 'main', repo]);
git('config', 'user.name', 'Test');
git('config', 'user.email', 'test@example.com');
writeFileSync(path.join(repo, 'notes.txt'), 'start\n');
git('add', '-A');
git('commit', '-q', '-m', 'init');

app.whenReady().then(async () => {
  try {
    const indexHtml = path.join(root, 'dist/index.html');
    const replies = {
      'https://openrouter.ai/api/v1/models': { data: [{ id: 'a/one:free', context_length: 8000, top_provider: {}, pricing: { prompt: '0', completion: '0' } }] },
      'https://openrouter.ai/api/v1/auth/key': { data: {} },
    };
    // A scripted model: first turn writes a file named after the task, second turn summarises.
    // Speaks native tool calls when the request offers tools, text tags otherwise.
    const turns = new Map();
    const complete = async ({ prompt, history = [], tools, onDelta }) => {
      const task = (history[0]?.content ?? prompt).split(' ')[0];
      const turn = turns.get(task) ?? 0;
      turns.set(task, turn + 1);
      await new Promise((r) => setTimeout(r, 150));
      if (turn > 0) {
        onDelta?.(`Added ${task}.txt.`);
        return { text: `Added ${task}.txt.`, usage: { input: 10, output: 5 } };
      }
      onDelta?.('Writing it now.');
      if (tools) return { text: 'Writing it now.', toolUses: [{ id: `w-${task}`, name: 'write_file', input: { path: `${task}.txt`, content: `${task} done` } }], usage: { input: 10, output: 5 } };
      const text = `Writing it now.\n<tool_call name="write_file">\n<path>\n${task}.txt\n</path>\n<content>\n${task} done\n</content>\n</tool_call>`;
      return { text, usage: { input: 10, output: 5 } };
    };
    const { refresh } = registerIpc({
      dataDir,
      appUrl: pathToFileURL(indexHtml).href,
      fetch: async (url) => {
        if (!(url in replies)) throw new Error('offline');
        return new Response(JSON.stringify(replies[url]));
      },
      complete,
    });
    const win = new BrowserWindow({
      show: false,
      width: 1360,
      height: 860,
      webPreferences: { sandbox: true, contextIsolation: true, preload: path.join(root, 'dist-electron/electron/preload.cjs') },
    });
    await win.loadFile(indexHtml);
    await win.webContents.executeJavaScript(`window.krytocode.keys.set('openrouter', 'test-key-not-real-0000')`);
    await refresh();
    await win.webContents.executeJavaScript(`localStorage.setItem('kryto.workspace', ${JSON.stringify(JSON.stringify(repo))}); location.reload()`);
    await new Promise((r) => win.webContents.once('did-finish-load', r));

    const js = (code) => win.webContents.executeJavaScript(`(async () => { ${code} })()`);
    const waitFor = async (code, label, ms = 10_000) => {
      const end = Date.now() + ms;
      for (;;) {
        const value = await js(code);
        if (value) return value;
        if (Date.now() > end) throw new Error(`Timed out: ${label}`);
        await new Promise((r) => setTimeout(r, 50));
      }
    };

    // Open the board from Search, then start two tasks through the form.
    await waitFor(`return Boolean(document.querySelector('main textarea'))`, 'the app');
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }))`);
    await waitFor(`const b = [...document.querySelectorAll('dialog[open] button.menu-item')].find((x) => x.textContent.startsWith('Background tasks')); b?.click(); return Boolean(b)`, 'background tasks in Search');
    await waitFor(`return Boolean(document.querySelector('dialog[open] textarea[aria-label="New task"]'))`, 'board');
    const startTask = (text) =>
      js(`
        const box = document.querySelector('dialog[open] textarea[aria-label="New task"]');
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
        setter.call(box, ${JSON.stringify(text)});
        box.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 30));
        [...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent === 'Start task').click();
      `);
    await startTask('alpha add a file');
    await waitFor(`return document.querySelector('dialog[open] textarea[aria-label="New task"]').value === ''`, 'first start');
    await startTask('beta add another file');

    const tasks = () => js(`return window.krytocode.tasks.list()`);
    await waitFor(`return (await window.krytocode.tasks.list()).filter((t) => t.status === 'review').length === 2`, 'both tasks finish');
    const [beta, alpha] = await tasks();
    assert.equal(alpha.title, 'alpha add a file');
    assert.notEqual(alpha.worktreePath, beta.worktreePath);
    assert.equal(readFileSync(path.join(alpha.worktreePath, 'alpha.txt'), 'utf8'), 'alpha done');
    assert.ok(!existsSync(path.join(repo, 'alpha.txt')), 'main checkout untouched until merge');
    assert.match(alpha.log, /Added alpha\.txt\./);

    // The board shows them under Review, with the open task's change count.
    await waitFor(`return document.querySelector('dialog[open] section[aria-label="Review"]')?.textContent.includes('alpha add a file')`, 'review column');
    await waitFor(`return document.querySelector('dialog[open] aside')?.textContent.includes('1 file changed')`, 'diff summary');
    if (process.env.SHOT) await new Promise((r) => setTimeout(r, 600));
    if (process.env.SHOT) writeFileSync(process.env.SHOT, (await win.webContents.capturePage()).toPNG());

    // Merge the open task (beta, started last) from its detail pane.
    await js(`[...document.querySelectorAll('dialog[open] aside button')].find((b) => b.textContent.includes('Merge into main')).click()`);
    await waitFor(`return (await window.krytocode.tasks.list()).some((t) => t.status === 'merged')`, 'merge');
    assert.equal(readFileSync(path.join(repo, 'beta.txt'), 'utf8'), 'beta done');
    assert.equal(git('log', '-1', '--format=%s'), `Merge branch '${beta.branch}'`);
    await waitFor(`return document.querySelector('dialog[open] section[aria-label="Done"]')?.textContent.includes('beta add another file')`, 'done column');

    console.log('tasks-ui: two tasks ran in parallel worktrees from the board, and one merged into main');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
