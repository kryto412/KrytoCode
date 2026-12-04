// Starting the packaged app twice must leave one running copy. Run: node test/exe-single.mjs [release folder]
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const exe = path.join(root, process.argv[2] ?? 'release', 'win-unpacked', 'KrytoCode.exe');
const profile = mkdtempSync(path.join(tmpdir(), 'kc-single-'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const started = [];
const start = () => {
  const child = spawn(exe, [`--user-data-dir=${profile}`], { stdio: 'ignore' });
  const run = { child, exited: false };
  child.once('exit', () => (run.exited = true));
  started.push(run);
  return run;
};
let failure = null;
try {
  const first = start();
  await wait(7000);
  if (first.exited) throw new Error('the first copy did not stay open');
  const second = start();
  for (let i = 0; i < 30 && !second.exited; i++) await wait(500);
  if (!second.exited) throw new Error('a second copy is still running 15s after it was started');
  if (first.exited) throw new Error('the first copy quit when the second one started');
} catch (error) {
  failure = error;
} finally {
  // Only the copies this script started.
  for (const run of started) if (!run.exited) try { execFileSync('taskkill', ['/pid', String(run.child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
}
console.log(failure ? `FAIL: ${failure.message}` : 'second start hands over to the first: OK');
process.exit(failure ? 1 : 0);
