// Starts an installed or unpacked copy of KrytoCode and checks that its window works. Used by the release workflow on every system.
// Run: node test/packaged-start.mjs <program> [picture.png] [-- extra flags]
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const at = args.indexOf('--');
const [program, picture] = at < 0 ? args : args.slice(0, at);
const flags = at < 0 ? [] : args.slice(at + 1);
const PORT = 9333;
const profile = mkdtempSync(path.join(tmpdir(), 'kc-start-'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let output = '';
const child = spawn(program, [...flags, `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, '--lang=en-US'], { stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
child.stdout.on('data', (d) => (output += d));
child.stderr.on('data', (d) => (output += d));
let ended = null;
child.once('error', (error) => (ended = error.message));
child.once('exit', (code, signal) => (ended ??= `it ended by itself (${signal ?? code})`));

async function check() {
  let page;
  for (const end = Date.now() + 60_000; !page; await wait(500)) {
    if (ended) throw new Error(ended);
    if (Date.now() > end) throw new Error('no window after 60 seconds');
    const targets = await fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json(), () => []);
    page = targets.find((t) => t.type === 'page' && t.url.startsWith('file:') && !t.url.includes('quickAsk'));
  }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => ((ws.onopen = resolve), (ws.onerror = () => reject(new Error('cannot talk to the window')))));
  const answers = new Map();
  const problems = [];
  let id = 0;
  ws.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    answers.get(message.id)?.(message.result);
    if (message.method === 'Runtime.exceptionThrown') problems.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
  };
  const send = (method, params = {}) => new Promise((resolve) => (answers.set(++id, resolve), ws.send(JSON.stringify({ id, method, params }))));
  const run = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }))?.result?.value;
  await send('Runtime.enable');
  let text = '';
  for (const end = Date.now() + 30_000; !text.includes('What should we build?'); await wait(300)) {
    if (Date.now() > end) throw new Error(`the home screen did not appear. On screen: ${text.slice(0, 300)}`);
    text = (await run('document.body.innerText')) ?? '';
  }
  // The window reaches the backend: the model list and a saved chat go through it.
  if ((await run('window.krytocode.models.list().then((view) => typeof view.models)')) !== 'object') throw new Error('the backend did not answer');
  if (picture) {
    await wait(1500);
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(picture, Buffer.from(shot.data, 'base64'));
  }
  if (problems.length) throw new Error(`errors in the window:\n${problems.join('\n')}`);
  ws.close();
}

let failure = null;
try {
  await Promise.race([check(), wait(110_000).then(() => Promise.reject(new Error('took too long')))]);
} catch (error) {
  failure = error;
}
// Only the copy this script started.
try {
  if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else process.kill(-child.pid, 'SIGKILL');
} catch {}
console.log(failure ? `FAIL: ${failure.message}\n--- app output ---\n${output.slice(-3000)}` : `${path.basename(program)} starts, shows its home screen and reaches its backend: OK`);
process.exit(failure ? 1 : 0);
