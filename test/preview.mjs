// The live preview's server side: what it finds in a project, what it serves and how it stops. Offline.
// Run: npm run build && node test/preview.mjs
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CheckpointManager } from '../dist-electron/electron/backend/checkpoints.js';
import { addressIn, detectPreview, PreviewServer, serveFolder } from '../dist-electron/electron/backend/preview.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const project = (files) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kc-preview-'));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), typeof text === 'string' ? text : JSON.stringify(text));
  }
  return dir;
};

// What it would show, and what it would run.
assert.equal(detectPreview(project({ 'notes.txt': 'x' })), null);
assert.deepEqual(detectPreview(project({ 'index.html': 'hi' })), { kind: 'static', root: '', page: 'index.html' });
assert.deepEqual(detectPreview(project({ 'public/index.html': 'hi' })), { kind: 'static', root: 'public', page: 'index.html' });
assert.deepEqual(detectPreview(project({ 'shop.html': 'hi' })), { kind: 'static', root: '', page: 'shop.html' });
const vite = { scripts: { dev: 'vite', start: 'node x' }, devDependencies: { vite: '8' } };
assert.deepEqual(detectPreview(project({ 'package.json': vite, 'index.html': 'hi' })), { kind: 'command', command: 'npm install && npm run dev', installs: true, reloadsItself: true });
assert.deepEqual(detectPreview(project({ 'package.json': vite, 'node_modules/vite/x': '', 'pnpm-lock.yaml': '' })), { kind: 'command', command: 'pnpm run dev', installs: false, reloadsItself: true });
assert.deepEqual(detectPreview(project({ 'package.json': { scripts: { start: 'node server.js' } } })), { kind: 'command', command: 'npm run start', installs: false, reloadsItself: false });
assert.equal(detectPreview(project({ 'package.json': { scripts: { test: 'x' } }, 'index.html': 'hi' })).kind, 'static');
assert.equal(detectPreview(project({ 'package.json': '{ broken', 'index.html': 'hi' })).kind, 'static');

// The address in what a dev server prints.
assert.equal(addressIn('  \u001b[32m➜\u001b[39m  Local:   \u001b[36mhttp://localhost:\u001b[1m5174\u001b[22m/\u001b[39m'), 'http://localhost:5174/');
assert.equal(addressIn('ready on http://0.0.0.0:3000'), 'http://localhost:3000/');
assert.equal(addressIn('Server listening on port 8080'), 'http://localhost:8080/');
assert.equal(addressIn('listening on :4000'), 'http://localhost:4000/');
assert.equal(addressIn('Port 5173 is in use, trying another one...'), null);
assert.equal(addressIn('Docs: https://vite.dev:4430/guide'), null);
assert.equal(addressIn('http://localhost.evil.com:3000/'), null);
assert.equal(addressIn('Debugger listening on ws://127.0.0.1:9229/abc'), null);

const until = async (check, label, ms = 20_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await sleep(40);
  }
  throw new Error(`Timed out: ${label}`);
};
/** Asks without tidying the path first, as a hostile page could. */
const get = (url, target, headers = {}) =>
  new Promise((resolve, reject) => {
    const { hostname, port } = new URL(url);
    http.get({ hostname, port, path: target, headers }, (res) => {
      let body = '';
      res.on('data', (d) => (body += d)).on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], body }));
    }).on('error', reject);
  });

const states = [];
const server = new PreviewServer((s) => states.push(s), { readyMs: 6000 });
const now = () => server.state;

// Plain pages.
const outside = project({ 'secret.txt': 'secret' });
const site = project({ 'index.html': '<h1>one</h1>', 'a b.js': 'export {}', 'docs/index.html': 'docs', '.env': 'KEY=1', '.git/config': 'x' });
try {
  symlinkSync(outside, path.join(site, 'link'), 'junction');
} catch {
  // needs a right this account does not have
}
await server.start(site);
assert.equal(now().state, 'running');
assert.match(now().url, /^http:\/\/127\.0\.0\.1:\d+\/index\.html$/);
const { url } = now();
assert.deepEqual(await get(url, '/'), { status: 200, type: 'text/html; charset=utf-8', body: '<h1>one</h1>' });
assert.match((await get(url, '/a%20b.js?v=1')).type, /javascript/);
assert.equal((await get(url, '/docs/')).body, 'docs');
for (const target of ['/.env', '/.git/config', '/../secret.txt', '/..%5Csecret.txt', '/%2e%2e/secret.txt', '/link/secret.txt', '/missing.html', '/%', '/a%00b']) assert.equal((await get(url, target)).status, 404, target);
assert.equal((await get(url, '/', { host: 'evil.example' })).status, 403, 'another site name pointed at this computer');

// Saving a file asks the panel to load the page again; hidden folders do not.
let version = now().version;
writeFileSync(path.join(site, 'index.html'), '<h1>two</h1>');
await until(() => now().version > version, 'the page to be loaded again');
await sleep(400);
version = now().version;
writeFileSync(path.join(site, '.git', 'config'), 'y');
await sleep(500);
assert.equal(now().version, version);
server.stop();
assert.equal(now().state, 'off');
await assert.rejects(get(url, '/'), 'the server is gone');

// A project's own command: found, waited for, and ended with everything it started.
const app = project({
  'package.json': { scripts: { dev: 'node server.js' } },
  'server.js': `const http = require('http'); const api = http.createServer((q, r) => r.setHeader('content-type', 'application/json').end('{}')); api.listen(0, '127.0.0.1', () => console.log('API on http://localhost:' + api.address().port)); const s = http.createServer((q, r) => r.setHeader('content-type', 'text/html').end('from the app')); console.log('starting'); setTimeout(() => s.listen(0, '127.0.0.1', () => console.log('Server ready at http://localhost:' + s.address().port + '/shop')), 300);`,
});
const starting = server.start(app);
assert.equal(now().state, 'starting');
assert.equal(now().command, 'npm run dev');
await starting;
assert.equal(now().state, 'running', JSON.stringify(now()));
assert.match(now().url, /^http:\/\/localhost:\d+\/shop$/);
const appUrl = now().url;
assert.equal((await get(appUrl, '/shop')).body, 'from the app');
server.stop();
await until(() => get(appUrl, '/').then(() => false, () => true), 'the command to end');

// It fails: the reason is kept.
await server.start(project({ 'package.json': { scripts: { dev: 'node server.js' } }, 'server.js': `throw new Error('no database here')` }));
assert.equal(now().state, 'failed');
assert.match(now().errors.join('\n'), /no database here/);
assert.doesNotMatch(now().errors.join('\n'), /node:internal/);
// It never gives an address.
await server.start(project({ 'package.json': { scripts: { dev: 'node server.js' } }, 'server.js': `console.log('thinking'); setInterval(() => {}, 1000)` }));
assert.equal(now().state, 'failed');
assert.match(now().errors.join('\n'), /did not give an address/);
// Stopped while it was starting: it must not come back.
const slow = server.start(app);
await sleep(50);
server.stop();
await slow;
await sleep(900);
assert.equal(now().state, 'off');
await assert.rejects(server.start(project({ 'notes.txt': 'x' })), /no page/i);
await assert.rejects(server.start(path.join(outside, 'gone')), /does not exist/);
// The page as it was before a reply: changed files come from the checkpoint, new ones are not there yet, deleted ones are.
{
  const dir = project({ 'index.html': 'old page', 'css/shop.css': 'old style', 'gone.js': 'old script', 'same.txt': 'same' });
  const saved = new CheckpointManager();
  for (const file of ['index.html', 'css/shop.css', 'gone.js', 'new.js']) saved.track(dir, 7, file);
  writeFileSync(path.join(dir, 'index.html'), 'new page');
  writeFileSync(path.join(dir, 'css', 'shop.css'), 'new style');
  writeFileSync(path.join(dir, 'new.js'), 'new script');
  rmSync(path.join(dir, 'gone.js'));
  const old = await serveFolder(dir, saved.before(dir, 7));
  const at = `http://127.0.0.1:${old.address().port}/`;
  assert.deepEqual(await get(at, '/'), { status: 200, type: 'text/html; charset=utf-8', body: 'old page' });
  assert.deepEqual(await get(at, '/css/shop.css?v=2'), { status: 200, type: 'text/css; charset=utf-8', body: 'old style' });
  assert.equal((await get(at, '/gone.js')).body, 'old script');
  assert.equal((await get(at, '/new.js')).status, 404);
  assert.equal((await get(at, '/same.txt')).body, 'same');
  assert.equal((await get(at, '/.krytocode/checkpoints/7/manifest.json')).status, 404);
  old.close();
}
assert.ok(states.length > 5);
console.log('preview: ok');
process.exit(0);
