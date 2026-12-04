// Closing the main window must end the packaged app. Run: node test/exe-close.mjs [release folder]
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const exe = path.join(root, process.argv[2] ?? 'release', 'win-unpacked', 'KrytoCode.exe');
const profile = mkdtempSync(path.join(tmpdir(), 'kc-close-'));
const app = spawn(exe, ['--remote-debugging-port=9357', `--user-data-dir=${profile}`], { stdio: 'ignore' });
let exited = false;
app.once('exit', () => (exited = true));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failure = null;
try {
  let page;
  for (let i = 0; i < 40 && !page; i++) {
    await wait(500);
    page = await fetch('http://127.0.0.1:9357/json').then((r) => r.json()).then((t) => t.find((x) => x.type === 'page' && !/quickAsk=1/.test(x.url)), () => null);
  }
  if (!page) throw new Error('main window not found (is another KrytoCode already using port 9357?)');
  await wait(6000);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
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
