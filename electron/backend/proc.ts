// Stopping a command started with `shell: true`.
import { spawn, type ChildProcess } from 'node:child_process';

/**
 * Stops the command and everything it started. On Windows the child is cmd.exe, and killing only it leaves
 * the real command (a dev server, a test watcher) running and holding the output pipes open.
 */
export function killTree(child: ChildProcess): void {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32' && child.pid) {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }).on('error', () => child.kill());
  } else {
    child.kill();
  }
}
