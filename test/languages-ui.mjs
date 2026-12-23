// Uzbek and Russian in the real window: the start language, switching, one whole edit, and texts that do not fit.
// Run after a build: electron test/languages-ui.mjs (SHOTS=<folder> saves pictures)
import { app, BrowserWindow } from 'electron';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { registerIpc } from '../dist-electron/electron/ipc.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = mkdtempSync(path.join(tmpdir(), 'kc-languages-'));
app.setPath('userData', dataDir);
for (const key of ['USERPROFILE', 'LOCALAPPDATA', 'APPDATA']) process.env[key] = dataDir;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = (name, args) => `<tool_call name="${name}">\n${Object.entries(args).map(([k, v]) => `<${k}>${v}</${k}>`).join('\n')}\n</tool_call>`;
setTimeout(() => (console.log('languages UI: took too long'), app.exit(1)), 80_000);

// Names, code and file names that stay as they are in every language.
const SAME = /^(KrytoCode|Side Chat|LM Studio|qwen.*|cart(\.test)?\.mjs|Broken Cart.*|Git|Ctrl.*|node --test.*|npm.*|AI|main|http.*|127\..*|test-writer.*|tok|EN|RU|UZ)$/i;

app.whenReady().then(async () => {
  try {
    const indexHtml = path.join(root, 'dist/index.html');
    const systems = [];
    const { refresh } = registerIpc({
      dataDir,
      appUrl: pathToFileURL(indexHtml).href,
      fetch: async (url) => {
        if (url === 'http://127.0.0.1:1234/api/v0/models') return new Response(JSON.stringify({ data: [{ id: 'qwen/qwen3.5-9b', type: 'llm' }] }));
        throw new Error('offline');
      },
      complete: async ({ prompt, system, onDelta }) => {
        systems.push(system);
        let text = 'Готово: 1.';
        if (system.startsWith('You explain')) text = '1: Сумма считается заново.';
        else if (prompt.includes('<tool_result name="read_file"')) text = call('edit_file', { path: 'cart.mjs', old: 'return totalCents;', new: 'return items.reduce((sum, item) => sum + item.priceCents * item.quantity, 0);' });
        else if (!prompt.includes('<tool_result')) text = `${call('read_file', { path: 'cart.mjs' })}\n${call('read_file', { path: 'cart.test.mjs' })}`;
        onDelta?.(text);
        return { text, usage: { input: 1200, output: 300 } };
      },
    });
    const win = new BrowserWindow({
      show: false, width: 1280, height: 800, useContentSize: true,
      webPreferences: { sandbox: true, contextIsolation: true, offscreen: true, additionalArguments: ['--kc-language=uz-Latn-UZ'], preload: path.join(root, 'dist-electron/electron/preload.cjs') },
    });
    const run = (code) => win.webContents.executeJavaScript(code);
    const wait = async (code, label) => {
      const end = Date.now() + 12_000;
      while (Date.now() < end) {
        if (await run(code).catch(() => false)) return;
        await sleep(100);
      }
      throw new Error(`Timed out: ${label}\n${(await run('document.body.innerText')).slice(0, 1500)}`);
    };
    const button = (label) => `[...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent).trim().startsWith(${JSON.stringify(label)}) && !b.disabled && b.checkVisibility())`;
    const click = async (label) => (await wait(`!!${button(label)}`, `button ${label}`), run(`${button(label)}.click()`));
    const shot = async (name) => process.env.SHOTS && writeFileSync(path.join(process.env.SHOTS, `${name}.png`), (await win.webContents.capturePage()).toPNG());
    /** Texts with English letters only, outside code, and buttons whose text does not fit. */
    const check = async (where) => {
      await sleep(400);
      const found = await run(`(() => {
        const english = [], cut = [];
        const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        while (walk.nextNode()) {
          const el = walk.currentNode.parentElement, text = walk.currentNode.data.trim();
          if (!text || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || el.closest('pre, code, script, style, .font-mono, textarea')) continue;
          english.push(text);
        }
        for (const b of document.querySelectorAll('button')) {
          if (!b.checkVisibility() || !b.textContent.trim()) continue;
          const box = b.getBoundingClientRect();
          if (b.scrollWidth > b.clientWidth + 1 && !b.querySelector('.truncate') && !b.classList.contains('truncate')) cut.push(b.textContent.trim());
          else if (box.width && (box.left < -1 || box.right > innerWidth + 1) && !b.closest('[inert], .sr-only')) cut.push('outside: ' + b.textContent.trim());
        }
        return { english, cut, wide: document.documentElement.scrollWidth > innerWidth + 1 };
      })()`);
      const known = new Set(ENGLISH);
      assert.deepEqual(found.english.filter((t) => known.has(t) && !SAME.test(t)), [], `${where}: English texts`);
      assert.deepEqual(found.cut, [], `${where}: buttons that do not fit`);
      assert.equal(found.wide, false, `${where}: the page scrolls sideways`);
    };
    const { TRANSLATIONS } = await import('../src/lib/translations.ts');
    const ENGLISH = Object.entries(TRANSLATIONS).filter(([key, [uz, ru]]) => key !== uz && key !== ru).map(([key]) => key);

    await win.loadFile(indexHtml);
    await refresh();
    await win.loadFile(indexHtml);
    await wait(`document.body.innerText.includes('Nima ustida ishlaymiz?')`, 'the home screen in Uzbek');
    await wait(`document.body.innerText.includes('kodingiz shu yerda qoladi')`, 'where the model runs, in Uzbek');
    assert.equal(await run('document.documentElement.lang'), 'uz');
    await check('home, Uzbek');
    await shot('uz-1-home');
    console.log('ok    an Uzbek Windows starts in Uzbek');

    await click('Avtomatik ishlar');
    await wait(`!!document.querySelector('dialog[open]')`, 'automations');
    await check('automations, Uzbek');
    await shot('uz-2-automations');
    await run(`document.querySelector('dialog[open]').dispatchEvent(new Event('cancel', { cancelable: true })); [...document.querySelectorAll('dialog[open] button')].find((b) => (b.getAttribute('aria-label') ?? '').includes('yopish'))?.click()`);
    await wait(`!document.querySelector('dialog[open]')`, 'automations closed');

    await run(`${button('Sozlamalar')}.click()`);
    await wait(`!!document.querySelector('dialog[open] [role=tab]')`, 'settings');
    await run(`[...document.querySelectorAll('dialog[open] [role=tab]')].find((t) => t.textContent.trim() === 'Appearance').click()`);
    await wait(`!!document.querySelector('dialog[open] [aria-label="Til"]')`, 'the language choice');
    await run(`document.querySelector('dialog[open] [aria-label="Til"]').click()`);
    await wait(`[...document.querySelectorAll('[role=option]')].some((o) => o.textContent.includes('Русский'))`, 'the languages');
    await run(`[...document.querySelectorAll('[role=option]')].find((o) => o.textContent.includes('Русский')).click()`);
    await wait(`document.querySelector('aside, [aria-label="Боковая панель"]')?.innerText.includes('Новая задача')`, 'Russian at once');
    await shot('ru-0-settings');
    await win.loadFile(indexHtml);
    await wait(`document.body.innerText.includes('Над чем поработаем?')`, 'Russian after a restart');
    assert.equal(await run('document.documentElement.lang'), 'ru');
    await check('home, Russian');
    for (const el of ['h1', 'main button', 'main textarea']) assert.match(await run(`getComputedStyle(document.querySelector(${JSON.stringify(el)})).fontFamily`), /^"?Segoe UI/, `${el}: one font for Russian`);
    console.log('ok    Russian applies at once and is remembered');

    await click('Попробовать пример');
    await wait(`document.querySelector('main textarea').value.startsWith('Исправь сумму')`, 'the sample request in Russian');
    await click('Отправить');
    await wait(`document.querySelector('main').innerText.includes('Хочет изменить 1 строку в cart.mjs')`, 'the permission request');
    assert.match(await run(`document.querySelector('main').innerText`), /Файлы прочитаны: cart\.mjs и cart\.test\.mjs/);
    await check('permission request, Russian');
    await shot('ru-1-ask');
    await click('Разрешить эту правку');
    await wait(`document.querySelector('main').innerText.includes('Изменён 1 файл')`, 'the summary');
    await check('reply, Russian');
    await click('Посмотреть изменения');
    await click('Объяснить простыми словами');
    await wait(`document.body.innerText.includes('Сумма считается заново.')`, 'the explanation');
    await check('review, Russian');
    await shot('ru-2-review');
    assert.ok(systems.every((s) => /Write in Russian/.test(s)), 'the model is asked for Russian, also for the explanation');
    await click('Оставить изменение');
    await wait(`document.querySelector('main').innerText.includes('Оставлено')`, 'kept');
    console.log('ok    a whole edit in Russian');
    console.log('\nlanguages UI: all passed');
    app.exit(0);
  } catch (error) {
    console.log(`FAIL  ${String(error?.message ?? error).slice(0, 2500)}`);
    app.exit(1);
  }
});
