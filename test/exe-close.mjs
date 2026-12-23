// Closing the main window must end the packaged app. Run: node test/exe-close.mjs [release folder]
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const exe = path.join(root, process.argv[2] ?? 'release', 'win-unpacked', 'KrytoCode.exe');
const profile = mkdtempSync(path.join(tmpdir(), 'kc-close-'));
// A free port each time: a program left over from an earlier run can hold a fixed one and never answer.
// The empty home folder keeps the app from starting the user's own LM Studio, which would outlive this test.
const env = { ...process.env, USERPROFILE: profile, LOCALAPPDATA: profile, APPDATA: profile };
const app = spawn(exe, ['--remote-debugging-port=0', `--user-data-dir=${profile}`], { stdio: 'ignore', env });
let exited = false;
app.once('exit', () => (exited = true));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failure = null;
try {
  let page;
  for (let i = 0; i < 40 && !page; i++) {
    await wait(500);
    try {
      const port = readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0].trim();
      const pages = await (await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(2000) })).json();
      page = pages.find((x) => x.type === 'page' && !/quickAsk=1/.test(x.url));
    } catch {
      // not started yet
    }
  }
  if (!page) throw new Error('main window not found');
  await wait(6000);
  if (exited) throw new Error('the app window was closed before the test closed it (by you or another program?)');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error('could not connect to the app window')), { once: true });
  });
  ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: 'window.close()' } }));
  for (let i = 0; i < 30 && !exited; i++) await wait(500);
  if (!exited) throw new Error('the app is still running 15s after its window closed');
} catch (error) {
  failure = error;
} finally {
  // Only the instance this script started.
  if (!exited) try { execFileSync('taskkill', ['/pid', String(app.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
}
console.log(failure ? `FAIL: ${failure.message}` : 'close quits the app: OK');
process.exit(failure ? 1 : 0);
