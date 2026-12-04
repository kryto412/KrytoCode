// LM Studio's server does not run after a reboot, so start it with its own CLI when it is installed.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { log } from './opencode.js';

const WAIT_MS = 30_000;

/** Resolves true once `isUp` does, starting the server first if it has to. */
export async function ensureLmStudio(isUp: () => Promise<boolean>): Promise<boolean> {
  if (await isUp()) return true;
  const bin = path.join(homedir(), '.lmstudio', 'bin', process.platform === 'win32' ? 'lms.exe' : 'lms');
  if (!existsSync(bin)) return false;
  log('starting the LM Studio server');
  let failed = false;
  // No pipes: the service lms leaves running would hold them open.
  const child = spawn(bin, ['server', 'start'], { windowsHide: true, stdio: 'ignore' });
  child.on('error', (error) => ((failed = true), log(`lms server start failed: ${error.message}`)));
  child.on('exit', (code) => code && ((failed = true), log(`lms server start exited code=${code}`)));
  const deadline = Date.now() + WAIT_MS;
  while (Date.now() < deadline && !failed) {
    await new Promise((r) => setTimeout(r, 1_000));
    if (await isUp()) return true;
  }
  log('LM Studio server did not answer');
  return false;
}
