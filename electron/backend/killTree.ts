import { spawn, type ChildProcess } from 'node:child_process';

/**
 * Ends a command and everything it started. Commands run through a shell, so killing only the
 * child would end the shell and leave the real program running, with its output still open.
 * On macOS and Linux the command must be spawned with `detached: true` to be its own group.
 */
export function killTree(child: ChildProcess): void {
  if (!child.pid || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill());
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
}

/** Spawn options that let killTree reach the whole command. */
export const OWN_GROUP = { detached: process.platform !== 'win32' };
