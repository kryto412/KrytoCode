// Runs the project's check command and returns only the failing lines.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { VerifyResult } from '../../src/types/ipc.js';

export const DEFAULT_CHECK = 'npx tsc --noEmit';
const MAX_ERROR_LINES = 40;
const ERROR_LINE = /\berror\b|\bTS\d{3,5}\b|\bFAIL(?:ED)?\b|\bERR!|Traceback|^\s*\w*Error:|:\d+:\d+/i;

export function failingLines(output: string): string[] {
  const lines = output.split(/\r?\n/).map((l) => l.trimEnd());
  const hits = lines.filter((l) => l && ERROR_LINE.test(l));
  return (hits.length ? hits : lines.filter(Boolean).slice(-10)).slice(0, MAX_ERROR_LINES);
}

export function runCheck(workspaceDir: string, command: string = DEFAULT_CHECK, timeoutMs = 180_000): Promise<VerifyResult> {
  const cwd = path.resolve(workspaceDir);
  if (!existsSync(cwd)) return Promise.reject(new Error('Workspace folder does not exist'));
  const cmd = command.trim() || DEFAULT_CHECK;
  if (cmd.length > 300 || /[\r\n]/.test(cmd)) return Promise.reject(new Error('Invalid check command'));
  return new Promise((resolve) => {
    const child = spawn(cmd, { cwd, shell: true, windowsHide: true });
    let output = '';
    const collect = (chunk: Buffer) => {
      if (output.length < 400_000) output += chunk.toString('utf8');
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ ok: false, exitCode: -1, errors: [error.message] });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const exitCode = code ?? -1;
      resolve({ ok: exitCode === 0, exitCode, errors: exitCode === 0 ? [] : failingLines(output) });
    });
  });
}
