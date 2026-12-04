// The page the browser lands on after sign-in, success and failure. Offline.
// Run: npm run build && electron test/oauth-page.mjs
import { app, BrowserWindow } from 'electron';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { waitForOAuthCode } from '../dist-electron/electron/backend/oauth.js';

const dataDir = mkdtempSync(path.join(tmpdir(), 'kc-page-'));
app.setPath('userData', dataDir);

app.whenReady().then(async () => {
  try {
    const win = new BrowserWindow({ show: false, width: 1200, height: 800, webPreferences: { sandbox: true, offscreen: true } });
    const visit = async (query, shot) => {
      const outcome = waitForOAuthCode(20_000).then((code) => ({ code }), (error) => ({ error: error.message }));
      await win.loadURL(`http://127.0.0.1:54321/auth/callback?${query}`);
      await new Promise((r) => setTimeout(r, 700));
      writeFileSync(path.join(process.env.SHOTS ?? dataDir, shot), (await win.webContents.capturePage()).toPNG());
      const page = await win.webContents.executeJavaScript(`({ title: document.title, text: document.body.innerText, search: location.search, icon: !!document.querySelector('link[rel="icon"]'), html: document.documentElement.outerHTML })`);
      return { ...page, outcome: await outcome };
    };

    const ok = await visit('code=one-time-code-123', 'signin-done.png');
    assert.deepEqual(ok.outcome, { code: 'one-time-code-123' });
    assert.equal(ok.title, 'Signed in · KrytoCode');
    assert.ok(ok.icon);
    assert.match(ok.text, /Signed in to KrytoCode/);
    assert.equal(ok.search, '', 'the one-time code leaves the address bar');
    assert.doesNotMatch(ok.html, /one-time-code-123/);

    const bad = await visit('error_description=%3Cimg+src%3Dx%3E', 'signin-failed.png');
    assert.deepEqual(bad.outcome, { error: '<img src=x>' });
    assert.equal(bad.title, 'Sign-in not finished · KrytoCode');
    assert.match(bad.text, /try again/i);
    assert.doesNotMatch(bad.html, /<img/);
    assert.equal(bad.search, '');

    console.log('sign-in page OK');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
