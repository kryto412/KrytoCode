// Check command detection, the per-project override and running a check. Offline.
// Run: npx tsc -p tsconfig.electron.json && node test/check-command.mjs
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { detectCheck, failingLines, resolveCheck, runCheck } from '../dist-electron/electron/backend/verify.js';
import { Config } from '../dist-electron/electron/backend/config.js';

const root = mkdtempSync(path.join(tmpdir(), 'kc-check-'));
let n = 0;
const project = (files) => {
  const dir = path.join(root, `p${n++}`);
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), text);
  }
  mkdirSync(dir, { recursive: true });
  return dir;
};
const pkg = (scripts, extra = {}) => JSON.stringify({ name: 'x', scripts, ...extra });
const cmd = (dir, platform = 'linux') => detectCheck(dir, platform)?.command ?? null;

// package.json: typecheck, then lint, then test, with the project's package manager.
assert.equal(cmd(project({ 'package.json': pkg({ typecheck: 'tsc', lint: 'eslint .', test: 'vitest' }) })), 'npm run typecheck && npm run lint && npm run test');
assert.equal(cmd(project({ 'package.json': pkg({ 'type-check': 'tsc' }), 'pnpm-lock.yaml': '' })), 'pnpm run type-check');
assert.equal(cmd(project({ 'package.json': pkg({ test: 'jest' }), 'yarn.lock': '' })), 'yarn run test');
assert.equal(cmd(project({ 'package.json': pkg({ lint: 'eslint .' }), 'bun.lock': '' })), 'bun run lint');
// npm's placeholder test and watch-mode tests are left out.
assert.equal(cmd(project({ 'package.json': pkg({ test: 'echo "Error: no test specified" && exit 1' }) })), null);
assert.equal(cmd(project({ 'package.json': pkg({ test: 'jest --watchAll' }) })), null);
// No typecheck script, but TypeScript is set up: tsc first.
assert.equal(
  cmd(project({ 'package.json': pkg({ test: 'node t.js' }, { devDependencies: { typescript: '5' } }), 'tsconfig.json': '{}' })),
  'npx tsc --noEmit && npm run test',
);
assert.match(detectCheck(project({ 'package.json': pkg({ typecheck: 'tsc', test: 'x' }) })).reason, /package\.json: typecheck, test/);
// A package.json with nothing useful falls through to other languages.
assert.equal(cmd(project({ 'package.json': pkg({ start: 'node .' }), 'Cargo.toml': '' })), 'cargo check --all-targets');
assert.equal(cmd(project({ 'package.json': '{not json', 'go.mod': 'module x' })), 'go vet ./...');

// Python: tools named in the config, the project's venv, else compileall.
assert.equal(
  cmd(project({ 'pyproject.toml': '[tool.ruff]\nline-length = 100\n[tool.mypy]\nstrict = true\n[tool.pytest.ini_options]\n' })),
  'python3 -m ruff check . && python3 -m mypy . && python3 -m pytest -q',
);
assert.equal(cmd(project({ 'requirements.txt': 'x', 'tests/test_a.py': '', '.venv/bin/python': '' })), '.venv/bin/python -m pytest -q');
assert.equal(cmd(project({ 'pytest.ini': '', 'main.py': '', '.venv/Scripts/python.exe': '' }), 'win32'), '.venv\\Scripts\\python.exe -m pytest -q');
assert.equal(cmd(project({ 'main.py': 'print(1)' }), 'win32'), 'python -m compileall -q -x venv .');

// Other build systems.
assert.equal(cmd(project({ 'App.csproj': '' })), 'dotnet build');
assert.equal(cmd(project({ 'pom.xml': '', mvnw: '' })), './mvnw -q test-compile');
assert.equal(cmd(project({ 'pom.xml': '', 'mvnw.cmd': '' }), 'win32'), 'mvnw.cmd -q test-compile');
assert.equal(cmd(project({ 'build.gradle.kts': '' })), 'gradle -q testClasses');
assert.equal(cmd(project({ 'tsconfig.json': '{}' })), 'npx tsc --noEmit');
assert.equal(detectCheck(project({ 'README.md': 'hi' })), null, 'nothing to check');
assert.equal(detectCheck(path.join(root, 'missing')), null, 'missing folder');

// The user's command wins over detection.
const ts = project({ 'tsconfig.json': '{}' });
assert.deepEqual(resolveCheck(ts, 'make check'), { command: 'make check', source: 'custom', reason: 'Set for this project' });
assert.equal(resolveCheck(ts, '  ').command, 'npx tsc --noEmit');

// Config keeps the override per project, across restarts; empty clears it.
const cfgDir = mkdtempSync(path.join(tmpdir(), 'kc-check-cfg-'));
const config = new Config(cfgDir, []);
assert.equal(config.checkCommand(ts), null);
config.setCheckCommand(ts, ' npm run verify ');
assert.equal(new Config(cfgDir, []).checkCommand(ts), 'npm run verify', 'survives a restart');
assert.equal(config.checkCommand(path.join(root, 'other')), null);
config.setCheckCommand(ts, '');
assert.equal(new Config(cfgDir, []).checkCommand(ts), null, 'cleared');

// Running: skipped without a command, failing lines without colour codes, CI set.
assert.deepEqual(await runCheck(ts, null), { ok: true, exitCode: 0, errors: [], skipped: true });
const node = JSON.stringify(process.execPath);
const pass = await runCheck(ts, `${node} -e "process.exit(process.env.CI ? 0 : 3)"`);
assert.equal(pass.ok, true, 'CI is set for the check');
const fail = await runCheck(ts, `${node} -e "console.error('\\u001b[31msrc/a.ts:3:5 - error TS2322: bad\\u001b[0m'); process.exit(2)"`);
assert.equal(fail.ok, false);
assert.equal(fail.exitCode, 2);
assert.deepEqual(fail.errors, ['src/a.ts:3:5 - error TS2322: bad']);
assert.match(fail.command, /process\.exit\(2\)/);
await assert.rejects(runCheck(ts, 'a\nb'), /Invalid check command/);
assert.deepEqual(failingLines('ok\nall good'), ['ok', 'all good']);

console.log('check-command: ok');
