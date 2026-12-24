// Runs the test/*.mjs scripts and prints one summary.
//   npm test                  offline tests: node + Electron (builds first)
//   npm run test:node         offline Node tests only (no Electron window)
//   node scripts/test.mjs live        tests that reach OpenCode's free models over the internet
//   node scripts/test.mjs exe         tests of the packaged Windows app (run `npm run build:win` first)
//   node scripts/test.mjs agent-loop ui-local   run named tests
// Add --no-build to skip the build step.
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

// Each test belongs to one group; a new test file must be listed here (the run fails if one is not).
const groups = {
  node: ['agent-loop', 'agent-native', 'automations', 'basics', 'check-command', 'cost-allow', 'design', 'explain', 'failover-identity', 'free-keyless', 'i18n', 'local-failover', 'mcp-tools', 'model-check', 'model-health', 'model-roles', 'orchestrate', 'preview', 'project-rules', 'stay-local', 'symbols', 'tasks', 'status'],
  electron: ['automations-ui', 'basics-ui', 'catalog-ui', 'chat-storage', 'chat-stream', 'design-ui', 'ipc-roundtrip', 'languages-ui', 'oauth-page', 'oauth-providers', 'plugins-skills', 'preview-ui', 'project-rules-ui', 'providers-harden', 'stay-local-ui', 'tasks-ui', 'ui-local'],
  live: ['agent-live', 'each-model-strict', 'opencode-backend-live'],
  exe: ['exe-close', 'exe-single'],
  // Need a server or app you start by hand; run these directly with node (see each file's header).
  manual: ['opencode-live', 'exe-smoke', 'packaged-start', 'who-am-i'],
};
const runner = { node: 'node', electron: 'electron', live: 'node', exe: 'node' };
const TIMEOUT_MS = { node: 60_000, electron: 90_000, live: 240_000, exe: 90_000 };

const args = process.argv.slice(2);
const noBuild = args.includes('--no-build');
const picks = args.filter((a) => !a.startsWith('--'));
const groupOf = (name) => Object.keys(groups).find((g) => groups[g].includes(name));

// Every test/*.mjs file must be in a group, so nothing is silently skipped.
const { readdirSync } = await import('node:fs');
const unlisted = readdirSync(path.join(root, 'test')).filter((f) => f.endsWith('.mjs')).map((f) => f.slice(0, -4)).filter((n) => !groupOf(n));
if (unlisted.length) {
  console.error(`Not in any group in scripts/test.mjs: ${unlisted.join(', ')}`);
  process.exit(1);
}

let selected = [];
for (const pick of picks.length ? picks : ['node', 'electron']) {
  if (groups[pick]) selected.push(...groups[pick].map((name) => ({ name, group: pick })));
  else if (groupOf(pick)) selected.push({ name: pick, group: groupOf(pick) });
  else {
    console.error(`Unknown test or group: ${pick}. Groups: ${Object.keys(groups).join(', ')}`);
    process.exit(1);
  }
}
const manual = selected.filter((t) => t.group === 'manual');
if (manual.length) {
  console.error(`${manual.map((t) => t.name).join(', ')} need a server or app started by hand; run with node directly (see the file's header).`);
  process.exit(1);
}

const sh = (cmd, cmdArgs) => spawnSync(cmd, cmdArgs, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
if (!noBuild) {
  // Electron tests load dist/ and dist-electron/; the rest only need dist-electron/.
  const full = selected.some((t) => t.group === 'electron');
  console.log(full ? '> npm run build' : '> tsc -p tsconfig.electron.json');
  const r = full ? sh('npm', ['run', 'build']) : sh('npx', ['tsc', '-p', 'tsconfig.electron.json']);
  if (r.status !== 0) process.exit(r.status ?? 1);
}

// Chromium prints internal log lines like "[123:1206/202802.2:ERROR:dbus/bus.cc:406] ..."; hide them in failure output.
const chromiumNoise = /^\[\d+:\d+\/\d+\.\d+:(ERROR|WARNING|INFO|VERBOSE\d*):/;
const has = (tool) => spawnSync('which', [tool]).status === 0;
const electronBin = () => {
  const bin = createRequire(import.meta.url)('electron'); // the electron package exports the binary path
  if (process.platform !== 'linux') return [bin, []]; // Windows / macOS: run as is
  // Linux CI or containers: no screen and no keychain. Use a virtual screen (xvfb-run) and a throwaway
  // keyring (gnome-keyring in its own D-Bus session) so the key vault can save keys like on Windows.
  const flags = ['--no-sandbox', '--password-store=gnome-libsecret'];
  if (process.env.DISPLAY || !has('xvfb-run')) return [bin, flags];
  if (!process.env.DBUS_SESSION_BUS_ADDRESS && has('dbus-run-session') && has('gnome-keyring-daemon')) {
    const script = 'printf test | XDG_DATA_HOME="$(mktemp -d)" gnome-keyring-daemon --unlock --components=secrets >/dev/null; exec xvfb-run -a "$@"';
    return ['dbus-run-session', ['--', 'sh', '-c', script, 'sh', bin, ...flags]];
  }
  return ['xvfb-run', ['-a', bin, ...flags]];
};

function run({ name, group }) {
  const file = path.join('test', `${name}.mjs`);
  const [cmd, pre] = runner[group] === 'electron' ? electronBin() : [process.execPath, []];
  return new Promise((resolve) => {
    const started = Date.now();
    // The tests look for English texts, whatever language Windows uses.
    const args = runner[group] === 'electron' ? ['--lang=en-US', file] : [file];
    const child = spawn(cmd, [...pre, ...args], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', (d) => (output += d));
    child.stderr.on('data', (d) => (output += d));
    const timer = setTimeout(() => {
      output += `\n[timed out after ${TIMEOUT_MS[group] / 1000}s]`;
      child.kill('SIGKILL');
    }, TIMEOUT_MS[group]);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ name, group, ok: code === 0, seconds: (Date.now() - started) / 1000, output });
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ name, group, ok: false, seconds: 0, output: String(err) });
    });
  });
}

const results = [];
for (const test of selected) {
  process.stdout.write(`${test.group.padEnd(8)} ${test.name.padEnd(22)} `);
  const result = await run(test); // one at a time: Electron tests share ports and temp folders
  results.push(result);
  console.log(`${result.ok ? 'pass' : 'FAIL'}  ${result.seconds.toFixed(1)}s`);
}

const failed = results.filter((r) => !r.ok);
for (const r of failed) console.log(`\n--- ${r.name} output ---\n${r.output.trim().split('\n').filter((l) => !chromiumNoise.test(l)).slice(-40).join('\n')}`);
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
