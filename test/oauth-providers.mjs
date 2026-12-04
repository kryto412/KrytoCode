// A sign-in provider that Supabase has switched off must not open the browser. Offline.
// Run: npm run build && electron test/oauth-providers.mjs
import { app, BrowserWindow } from 'electron';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { registerIpc } from '../dist-electron/electron/ipc.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = mkdtempSync(path.join(tmpdir(), 'kc-oauth-'));
app.setPath('userData', dataDir);
process.env.USERPROFILE = dataDir;
process.env.LOCALAPPDATA = dataDir;
process.env.APPDATA = dataDir;

app.whenReady().then(async () => {
  try {
    const indexHtml = path.join(root, 'dist/index.html');
    registerIpc({ dataDir, appUrl: pathToFileURL(indexHtml).href, fetch: async () => { throw new Error('offline'); } });
    const win = new BrowserWindow({
      show: false,
      width: 1200,
      height: 900,
      webPreferences: { sandbox: true, contextIsolation: true, preload: path.join(root, 'dist-electron/electron/preload.cjs'), offscreen: true },
    });
    await win.loadFile(indexHtml);
    const run = (code) => win.webContents.executeJavaScript(code);
    await run(`localStorage.setItem('kryto.supabase.config', JSON.stringify({ url: 'https://stub.supabase.co', anonKey: 'stub-anon-key' }))`);
    await win.loadFile(indexHtml);
    // Stand in for Supabase, and record what would have gone to the system browser.
    await run(`
      window.opened = [];
      window.open = (url) => { window.opened.push(String(url)); return null; };
      window.external_ = { github: false, google: true, email: true };
      const real = window.fetch;
      window.fetch = (url, init) => String(url) === 'https://stub.supabase.co/auth/v1/settings'
        ? Promise.resolve(new Response(JSON.stringify({ external: window.external_ })))
        : real(url, init);
      0; // a function cannot be sent back to the test
    `);
    const wait = (code, ms = 10_000) =>
      run(`new Promise((resolve, reject) => {
        const until = Date.now() + ${ms};
        const tick = () => { let v; try { v = (${code})(); } catch (e) {} if (v) return resolve(v); if (Date.now() > until) return reject(new Error('timed out: ' + ${JSON.stringify(code)} + ' :: ' + document.body.innerText.slice(0, 900))); setTimeout(tick, 100); };
        tick();
      })`);
    const click = (test) => wait(`() => { const el = [...document.querySelectorAll('button')].find((b) => !b.disabled && (${test})); if (el) el.click(); return !!el; }`);

    await click(`b.getAttribute('aria-label')?.startsWith('Account:')`);
    await click(`/settings/i.test(b.getAttribute('aria-label') || b.title || b.textContent)`);
    await click(`b.textContent.trim() === 'Account'`);

    await click(`b.textContent.trim() === 'Sign in with GitHub'`);
    await wait(`() => document.body.innerText.includes('GitHub sign-in is not switched on')`);
    assert.deepEqual(await run('window.opened'), []);
    await new Promise((r) => setTimeout(r, 500));
    writeFileSync(path.join(process.env.SHOTS ?? dataDir, 'oauth-off.png'), (await win.webContents.capturePage()).toPNG());

    // A provider that is switched on still opens the browser.
    await click(`b.textContent.trim() === 'Sign in with Google'`);
    await wait(`() => window.opened.length === 1`);
    assert.match(await run('window.opened[0]'), /^https:\/\/stub\.supabase\.co\/auth\/v1\/authorize\?provider=google/);

    // A sign-in that fails after the browser opened is explained without Electron's internal wording.
    await fetch('http://127.0.0.1:54321/auth/callback?error_description=Access+was+denied');
    await wait(`() => document.body.innerText.includes('Access was denied')`);
    assert.doesNotMatch(await run('document.body.innerText'), /remote method/);

    console.log('sign-in providers OK');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
