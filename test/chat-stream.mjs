// A reply that finishes right behind its text must still deliver all of it.
// Run: npm run build && electron test/chat-stream.mjs
import { app, BrowserWindow } from 'electron';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { registerIpc } from '../dist-electron/electron/ipc.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = mkdtempSync(path.join(tmpdir(), 'kc-stream-'));
app.setPath('userData', dataDir);
// Keep the test offline: hide any real OpenCode install from the backend.
process.env.USERPROFILE = dataDir;
process.env.LOCALAPPDATA = dataDir;
process.env.APPDATA = dataDir;

app.whenReady().then(async () => {
  try {
    const indexHtml = path.join(root, 'dist/index.html');
    registerIpc({
      dataDir,
      appUrl: pathToFileURL(indexHtml).href,
      fetch: async () => {
        throw new Error('offline');
      },
      complete: async ({ prompt, onDelta }) => {
        onDelta?.('first ');
        onDelta?.('last');
        if (prompt === 'fail') throw new Error('model crashed');
        return { text: 'first last', usage: { input: 1, output: 1 } };
      },
    });
    const win = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true, contextIsolation: true, preload: path.join(root, 'dist-electron/electron/preload.cjs') },
    });
    await win.loadFile(indexHtml);

    const result = await win.webContents.executeJavaScript(`(async () => {
      // The listener is dropped as soon as send settles, as the app does it.
      const ask = async (content) => {
        const id = crypto.randomUUID();
        let text = '';
        const off = window.krytocode.chat.onDelta((from, delta) => { if (from === id) text += delta; });
        try {
          await window.krytocode.chat.send(id, { provider: 'lmstudio', modelId: 'm', system: 's', messages: [{ role: 'user', content }] });
          return text;
        } catch (error) {
          return text + ' | ' + error.message;
        } finally {
          off();
        }
      };
      // Project rules can make the instructions long; they must not be refused.
      const long = crypto.randomUUID();
      await window.krytocode.chat.send(long, { provider: 'lmstudio', modelId: 'm', system: 'r'.repeat(60000), messages: [{ role: 'user', content: 'a' }] });
      // The Orchestrator runs through the same channel: header, plan, work and the advisor's review.
      const orchestrated = await (async () => {
        const id = crypto.randomUUID();
        let text = '';
        const off = window.krytocode.chat.onDelta((from, delta) => { if (from === id) text += delta; });
        const m = { provider: 'lmstudio', modelId: 'm' };
        const err = await window.krytocode.chat.send(id, { ...m, system: 's', messages: [{ role: 'user', content: 'a' }], orchestrate: { planner: [m], advisor: [{ provider: 'lmstudio', modelId: 'adv' }], reader: [], workers: [] } });
        off();
        return { text, err };
      })();
      const replies = [];
      for (let i = 0; i < 10; i++) replies.push(...(await Promise.all([ask('a'), ask('b'), ask('fail')])));
      return { replies, orchestrated };
    })()`);

    const { orchestrated } = result;
    // Four calls (plan, advisor check, work, review) at one token in and out each.
    assert.deepEqual(orchestrated.err, { input: 4, output: 4 });
    assert.match(orchestrated.text, /^<tool>Orchestrator: planner m, advisor adv, worker m<\/tool>/);
    assert.match(orchestrated.text, /<think>Plan \(m\):\nfirst last\n\nAdvisor \(adv\):\nfirst last<\/think>/);
    assert.match(orchestrated.text, /\*\*Advisor review\*\* \(adv\):\nfirst last$/);
    result.replies.forEach((text, i) => assert.equal(text, i % 3 === 2 ? 'first last | model crashed' : 'first last', `reply ${i}`));
    console.log('chat stream: every reply arrived whole OK');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
