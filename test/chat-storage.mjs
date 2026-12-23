// Chats are saved as files, the old localStorage history is migrated once, and search finds text in messages.
// Run: npm run build && electron test/chat-storage.mjs
import { app, BrowserWindow } from 'electron';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { registerIpc } from '../dist-electron/electron/ipc.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = mkdtempSync(path.join(tmpdir(), 'krytocode-chats-'));
app.setPath('userData', dataDir);
process.env.USERPROFILE = dataDir;
process.env.LOCALAPPDATA = dataDir;
process.env.APPDATA = dataDir;
const chatsDir = path.join(dataDir, 'chats');

const waitFor = async (check, what, ms = 10_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for ${what}`);
};

app.whenReady().then(async () => {
  try {
    const indexHtml = path.join(root, 'dist/index.html');
    registerIpc({ dataDir, appUrl: pathToFileURL(indexHtml).href, fetch: async () => { throw new Error('offline'); } });
    const win = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true, contextIsolation: true, preload: path.join(root, 'dist-electron/electron/preload.cjs') },
    });
    const js = (code) => win.webContents.executeJavaScript(code);
    // A question asked while the page is still going away is never answered, so wait for the new page.
    const reload = () => new Promise((resolve) => {
      win.webContents.once('did-finish-load', resolve);
      win.webContents.reloadIgnoringCache();
    });
    await win.loadFile(indexHtml);

    // The first page saves its empty task list as it starts; wait for that, or it can overwrite the one set below.
    await waitFor(() => js(`localStorage.getItem('kryto.threads') !== null && localStorage.getItem('kryto.activeThread') !== null`), 'the first page to start');

    // 1. An install from before this change: history in localStorage, no files yet.
    await js(`(() => {
      localStorage.setItem('kryto.threads', JSON.stringify([{ id: 't-1', folder: 'Chats', title: 'Old chat' }, { id: 't-2', folder: 'Chats', title: 'Other' }]));
      localStorage.setItem('kryto.activeThread', JSON.stringify('t-1'));
      localStorage.setItem('kryto.messagesByThread', JSON.stringify({
        't-1': [{ id: 1, from: 'user', text: 'remember the purple elephant' }, { id: 2, from: 'agent', text: 'Noted.' }],
        't-2': [{ id: 3, from: 'user', text: 'hello' }],
      }));
    })()`);
    await reload();
    await waitFor(() => js(`document.body.innerText.includes('remember the purple elephant')`), 'migrated chat on screen');
    assert.deepEqual(readdirSync(chatsDir).filter((f) => f.endsWith('.json')).sort(), ['t-1.json', 't-2.json']);
    assert.equal(JSON.parse(readFileSync(path.join(chatsDir, 't-1.json'), 'utf8'))[0].text, 'remember the purple elephant');
    assert.equal(await js(`localStorage.getItem('kryto.messagesByThread')`), null, 'old copy removed once the files hold it');

    // 2. Migration runs once: a stale localStorage copy that reappears does not overwrite the files.
    await js(`localStorage.setItem('kryto.messagesByThread', JSON.stringify({ 't-1': [{ id: 1, from: 'user', text: 'stale' }] }))`);
    const again = await js(`window.krytocode.chats.import({ 't-1': [{ id: 1, from: 'user', text: 'stale' }] })`);
    assert.deepEqual(again, { imported: 0, skipped: 0 });
    assert.equal(JSON.parse(readFileSync(path.join(chatsDir, 't-1.json'), 'utf8'))[0].text, 'remember the purple elephant');
    await js(`localStorage.removeItem('kryto.messagesByThread')`);

    // 3. A chat far past localStorage's ~5-10 MB cap saves and loads back on the next start.
    const big = await js(`(() => {
      const chunk = 'x'.repeat(100_000);
      const list = Array.from({ length: 150 }, (_, i) => ({ id: i + 1, from: i % 2 ? 'agent' : 'user', text: i === 149 ? 'the last line survives' : chunk }));
      window.krytocode.chats.save('t-1', list);
      return list.length;
    })()`);
    await waitFor(() => existsSync(path.join(chatsDir, 't-1.json')) && readFileSync(path.join(chatsDir, 't-1.json'), 'utf8').length > 14_000_000, 'big chat on disk');
    await reload();
    await waitFor(() => js(`document.body.innerText.includes('the last line survives')`), 'big chat after restart', 20_000);
    const loaded = await js(`window.krytocode.chats.load().then((r) => r.chats['t-1'].length)`);
    assert.equal(loaded, big);

    // 4. Removing a thread deletes its file.
    assert.ok(existsSync(path.join(chatsDir, 't-2.json')));
    await js(`window.krytocode.chats.remove('t-2')`);
    await waitFor(() => !existsSync(path.join(chatsDir, 't-2.json')), 't-2 removed');

    // 5. Search looks inside messages; bad ids are refused.
    await js(`window.krytocode.chats.save('t-3', [{ id: 9, from: 'agent', text: 'The deploy key rotates every Tuesday at noon.' }])`);
    await waitFor(() => existsSync(path.join(chatsDir, 't-3.json')), 't-3 saved');
    const hits = await js(`window.krytocode.chats.search('ROTATES every')`);
    assert.deepEqual(hits.map((h) => [h.threadId, h.messageId]), [['t-3', 9]]);
    assert.match(hits[0].snippet, /rotates every Tuesday/);
    assert.deepEqual(await js(`window.krytocode.chats.search('x')`), []);
    await js(`window.krytocode.chats.save('../escape', [{ id: 1, text: 'no' }])`);
    await new Promise((r) => setTimeout(r, 300));
    assert.ok(!existsSync(path.join(dataDir, 'escape.json')));

    console.log('Chat storage OK');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
