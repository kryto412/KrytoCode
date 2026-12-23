// Uzbek and Russian: every text the everyday screens can show has both, with the same blanks to fill in.
// Run: node test/i18n.mjs
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { answerIn, languageOf, setLanguage, tr, trn } from '../src/lib/i18n.ts';
import { TRANSLATIONS } from '../src/lib/translations.ts';
import { describeSteps } from '../src/lib/steps.ts';
import { scheduleText, whenText } from '../src/lib/schedule.ts';

const src = fileURLToPath(new URL('../src', import.meta.url));
const files = readdirSync(src, { recursive: true }).filter((f) => /\.tsx?$/.test(f) && !/graphify-out|i18n\.ts$|translations\.ts$/.test(f));
const STRING = String.raw`'((?:[^'\\]|\\.)*)'`;
const plain = new Set();
const counted = new Set();
const unquote = (s) => s.replace(/\\(.)/g, (_, c) => (c === 'n' ? '\n' : c));
for (const f of files) {
  const code = readFileSync(path.join(src, f), 'utf8');
  for (const m of code.matchAll(new RegExp(String.raw`\b(?:tr|msg)\(\s*${STRING}`, 'g'))) plain.add(unquote(m[1]));
  for (const m of code.matchAll(new RegExp(String.raw`\btrn\(\s*[^,]+,\s*${STRING},\s*${STRING}`, 'g'))) counted.add(unquote(m[2]));
}
assert.ok(plain.size > 300, `found ${plain.size} texts`);

const blanks = (s) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort().join();
const problems = [];
for (const key of [...plain, ...counted]) {
  const entry = TRANSLATIONS[key];
  if (!entry) problems.push(`missing: ${JSON.stringify(key)}`);
  else
    entry.forEach((text, i) => {
      const forms = text.split('|');
      if (!text.trim()) problems.push(`empty: ${key}`);
      if (counted.has(key) && i === 1 && forms.length !== 3) problems.push(`Russian needs three counting forms: ${key}`);
      for (const form of counted.has(key) ? forms : [text]) if (blanks(form) !== blanks(key)) problems.push(`different blanks: ${key} -> ${form}`);
    });
}
for (const key of Object.keys(TRANSLATIONS)) if (!plain.has(key) && !counted.has(key)) problems.push(`not used any more: ${JSON.stringify(key)}`);
assert.deepEqual(problems, []);

// Which language Windows asks for; everything that is not Uzbek or Russian is English.
assert.deepEqual(['uz-Latn-UZ', 'uz-Cyrl-UZ', 'ru', 'ru-RU', 'en-US', 'de', ''].map(languageOf), ['uz', 'uz', 'ru', 'ru', 'en', 'en', 'en']);

assert.equal(tr('Allow this edit'), 'Allow this edit', 'English outside the app');
assert.equal(answerIn(), '');
const files_ = (n) => trn(n, '{n} file changed', '{n} files changed');
assert.deepEqual([1, 2].map(files_), ['1 file changed', '2 files changed']);

setLanguage('ru');
assert.equal(tr('Allow this edit'), 'Разрешить эту правку');
assert.equal(tr('A text nobody translated'), 'A text nobody translated');
assert.deepEqual([1, 2, 5, 11, 21].map(files_), ['Изменён 1 файл', 'Изменено 2 файла', 'Изменено 5 файлов', 'Изменено 11 файлов', 'Изменён 21 файл']);
assert.equal(describeSteps(['read_file a.mjs:1-3', 'read_file b.mjs:1-3'])[0].title, 'Файлы прочитаны: a.mjs и b.mjs');
assert.equal(scheduleText({ every: 'week', day: 1, time: '09:00' }), 'По понедельникам в 09:00');
assert.match(whenText(new Date(2026, 11, 25, 9).getTime(), new Date(2026, 11, 23).getTime()), /^25 декабря в 09:00$/);
assert.match(answerIn(), /Russian/);

setLanguage('uz');
assert.equal(tr('Allow this edit'), 'Bu tahrirga ruxsat berish');
assert.equal(files_(3), '3 ta fayl o‘zgardi');
assert.equal(scheduleText({ every: 'week', day: 1, time: '09:00' }), 'Har dushanba, soat 09:00');
assert.match(answerIn(), /Uzbek/);
// $ in a file name must not be read as a pattern.
assert.ok(tr('Open: {title}', { title: '$& $1' }).includes('$& $1'));
setLanguage('en');
console.log(`i18n: ${plain.size + counted.size} texts, all assertions passed`);
