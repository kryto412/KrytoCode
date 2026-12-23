// Finds and runs the project's own check command and returns only the failing lines.
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { killTree, OWN_GROUP } from './killTree.js';
import type { CheckCommand, VerifyResult } from '../../src/types/ipc.js';

/** Used only when nothing better is found and the project has a tsconfig.json. */
export const DEFAULT_CHECK = 'npx tsc --noEmit';
const MAX_ERROR_LINES = 40;
const MAX_COMMAND = 300;
const ERROR_LINE = /\berror\b|\bTS\d{3,5}\b|\bFAIL(?:ED)?\b|\bERR!|Traceback|^\s*\w*Error:|:\d+:\d+/i;
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

export function failingLines(output: string): string[] {
  const lines = output.replace(ANSI, '').split(/\r?\n/).map((l) => l.trimEnd());
  const hits = lines.filter((l) => l && ERROR_LINE.test(l));
  return (hits.length ? hits : lines.filter(Boolean).slice(-10)).slice(0, MAX_ERROR_LINES);
}

export function assertCheckCommand(command: string): string {
  const cmd = command.trim();
  if (!cmd || cmd.length > MAX_COMMAND || /[\r\n]/.test(cmd)) throw new Error('Invalid check command');
  return cmd;
}

const readText = (file: string): string => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};

// Script names, fastest first. The first name found in each group is used.
const TYPECHECK_SCRIPTS = ['typecheck', 'type-check', 'check-types', 'types:check', 'tsc', 'check'];
const LINT_SCRIPTS = ['lint'];
const TEST_SCRIPTS = ['test', 'test:unit'];
// A test script that never ends, or npm's placeholder that always fails.
const UNUSABLE_TEST = /no test specified|--watch/i;

export function packageManager(dir: string): string {
  if (existsSync(path.join(dir, 'pnpm-lock.yaml'))) return 'pnpm';
  if (existsSync(path.join(dir, 'yarn.lock'))) return 'yarn';
  if (existsSync(path.join(dir, 'bun.lockb')) || existsSync(path.join(dir, 'bun.lock'))) return 'bun';
  return 'npm';
}

function fromPackageJson(dir: string): CheckCommand | null {
  const file = path.join(dir, 'package.json');
  if (!existsSync(file)) return null;
  let scripts: Record<string, unknown> = {};
  let deps: Record<string, unknown> = {};
  try {
    const pkg = JSON.parse(readText(file)) as { scripts?: Record<string, unknown>; dependencies?: Record<string, unknown>; devDependencies?: Record<string, unknown> };
    scripts = pkg.scripts ?? {};
    deps = { ...pkg.dependencies, ...pkg.devDependencies };
  } catch {
    return null;
  }
  const pm = packageManager(dir);
  const has = (name: string) => typeof scripts[name] === 'string' && (scripts[name] as string).trim() !== '';
  const pick = (names: string[]) => names.find(has);
  const steps: string[] = [];
  const used: string[] = [];
  const typecheck = pick(TYPECHECK_SCRIPTS);
  if (typecheck) {
    steps.push(`${pm} run ${typecheck}`);
    used.push(typecheck);
  } else if (existsSync(path.join(dir, 'tsconfig.json')) && 'typescript' in deps) {
    steps.push(DEFAULT_CHECK);
    used.push('tsc');
  }
  const lint = pick(LINT_SCRIPTS);
  if (lint) {
    steps.push(`${pm} run ${lint}`);
    used.push(lint);
  }
  const test = TEST_SCRIPTS.find((name) => has(name) && !UNUSABLE_TEST.test(scripts[name] as string));
  if (test) {
    steps.push(`${pm} run ${test}`);
    used.push(test);
  }
  if (!steps.length) return null;
  return { command: steps.join(' && '), source: 'detected', reason: `package.json: ${used.join(', ')}` };
}

function pythonBin(dir: string, platform: NodeJS.Platform): string {
  for (const venv of ['.venv', 'venv']) {
    const rel = platform === 'win32' ? `${venv}\\Scripts\\python.exe` : `${venv}/bin/python`;
    if (existsSync(path.join(dir, ...rel.split(/[\\/]/)))) return rel;
  }
  return platform === 'win32' ? 'python' : 'python3';
}

function fromPython(dir: string, platform: NodeJS.Platform): CheckCommand | null {
  const at = (name: string) => existsSync(path.join(dir, name));
  const pyproject = readText(path.join(dir, 'pyproject.toml'));
  const setupCfg = readText(path.join(dir, 'setup.cfg'));
  let rootPy = false;
  try {
    rootPy = readdirSync(dir).some((f) => f.endsWith('.py'));
  } catch {
    // unreadable folder: no Python
  }
  if (!pyproject && !setupCfg && !at('setup.py') && !at('requirements.txt') && !rootPy) return null;
  const py = pythonBin(dir, platform);
  const steps: string[] = [];
  const used: string[] = [];
  if (/^\[tool\.ruff\b/m.test(pyproject) || at('ruff.toml') || at('.ruff.toml')) {
    steps.push(`${py} -m ruff check .`);
    used.push('ruff');
  }
  if (/^\[tool\.mypy\b/m.test(pyproject) || at('mypy.ini') || at('.mypy.ini') || /^\[mypy\]/m.test(setupCfg)) {
    steps.push(`${py} -m mypy .`);
    used.push('mypy');
  }
  if (/^\[tool\.pytest\b/m.test(pyproject) || at('pytest.ini') || at('conftest.py') || /^\[tool:pytest\]/m.test(setupCfg) || at('tests') || at('test')) {
    steps.push(`${py} -m pytest -q`);
    used.push('pytest');
  }
  if (!steps.length) {
    // Byte-compiles every file: catches syntax errors without any tool installed.
    steps.push(`${py} -m compileall -q -x venv .`);
    used.push('compileall');
  }
  return { command: steps.join(' && '), source: 'detected', reason: `Python: ${used.join(', ')}` };
}

/** The best check for the project, or null when nothing fits. */
export function detectCheck(workspaceDir: string, platform: NodeJS.Platform = process.platform): CheckCommand | null {
  const dir = path.resolve(workspaceDir);
  const at = (name: string) => existsSync(path.join(dir, name));
  const win = platform === 'win32';
  const node = fromPackageJson(dir);
  if (node) return node;
  if (at('Cargo.toml')) return { command: 'cargo check --all-targets', source: 'detected', reason: 'Rust: Cargo.toml' };
  if (at('go.mod')) return { command: 'go vet ./...', source: 'detected', reason: 'Go: go.mod' };
  const python = fromPython(dir, platform);
  if (python) return python;
  let entries: string[] = [];
  try {
    entries = readdirSync(dir);
  } catch {
    return null;
  }
  if (entries.some((f) => /\.(sln|csproj|fsproj)$/i.test(f))) return { command: 'dotnet build', source: 'detected', reason: '.NET project' };
  if (at('pom.xml')) {
    const mvn = at(win ? 'mvnw.cmd' : 'mvnw') ? (win ? 'mvnw.cmd' : './mvnw') : 'mvn';
    return { command: `${mvn} -q test-compile`, source: 'detected', reason: 'Maven: pom.xml' };
  }
  if (at('build.gradle') || at('build.gradle.kts')) {
    const gradle = at(win ? 'gradlew.bat' : 'gradlew') ? (win ? 'gradlew.bat' : './gradlew') : 'gradle';
    return { command: `${gradle} -q testClasses`, source: 'detected', reason: 'Gradle build' };
  }
  if (at('tsconfig.json')) return { command: DEFAULT_CHECK, source: 'detected', reason: 'tsconfig.json' };
  return null;
}

/** The user's command for the project if set, else the detected one. */
export function resolveCheck(workspaceDir: string, custom?: string | null): CheckCommand | null {
  if (custom?.trim()) return { command: custom.trim(), source: 'custom', reason: 'Set for this project' };
  return detectCheck(workspaceDir);
}

export function runCheck(workspaceDir: string, command?: string | null, timeoutMs = 300_000, signal?: AbortSignal): Promise<VerifyResult> {
  const cwd = path.resolve(workspaceDir);
  if (!existsSync(cwd)) return Promise.reject(new Error('Workspace folder does not exist'));
  if (!command?.trim()) return Promise.resolve({ ok: true, exitCode: 0, errors: [], skipped: true });
  let cmd: string;
  try {
    cmd = assertCheckCommand(command);
  } catch (error) {
    return Promise.reject(error);
  }
  return new Promise((resolve) => {
    // CI=1 keeps test runners such as Vitest and Jest from waiting in watch mode.
    const env = { ...process.env, CI: '1', FORCE_COLOR: '0', NO_COLOR: '1' };
    const child = spawn(cmd, { cwd, shell: true, windowsHide: true, env, ...OWN_GROUP });
    let output = '';
    const collect = (chunk: Buffer) => {
      if (output.length < 400_000) output += chunk.toString('utf8');
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, timeoutMs);
    const stop = () => killTree(child);
    signal?.addEventListener('abort', stop, { once: true });
    child.on('error', (error) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      resolve({ ok: false, exitCode: -1, errors: [error.message], command: cmd });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      const exitCode = timedOut ? -1 : (code ?? -1);
      const late = timedOut ? [`The check took longer than ${Math.round(timeoutMs / 1000)} seconds and was stopped.`] : [];
      resolve({ ok: exitCode === 0, exitCode, errors: exitCode === 0 ? [] : [...late, ...failingLines(output)], command: cmd });
    });
  });
}
