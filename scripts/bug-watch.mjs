// Bug Watch: runs the checks, has free AI models review a rotating slice of the code, and writes one report.
// Used by .github/workflows/bug-watch.yml every 2 hours; also runs on your PC: npm run bugwatch
//   --files a.ts,b.ts     review these files instead of the rotating slice
//   --previous prev.md    last report; findings not in it are marked new
//   --no-checks           skip build and tests (AI review only)
// Writes bug-watch-report.md. On GitHub it also fills the job summary and the `new` and `failed` outputs.
// Needs no API key: it uses the keyless free providers KrytoCode already supports (OVHcloud, Kilo, Pollinations).
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const FILES_PER_RUN = Number(process.env.BUGWATCH_FILES ?? 6);
const RUN_EVERY_MS = 2 * 60 * 60 * 1000; // matches the workflow's schedule, so each run takes the next slice
const CHUNK_LINES = 350;

// Strongest first. A model that fails or is rate-limited hands over to the next one.
const MODELS = [
  ['ovh', 'Qwen3.5-397B-A17B'],
  ['ovh', 'gpt-oss-120b'],
  ['kilo', 'nvidia/nemotron-3-ultra-550b-a55b:free'],
  ['kilo', 'kilo-auto/free'],
  ['ovh', 'Qwen3.8-27B'],
  ['pollinations', 'openai-fast'],
];

const sh = (cmd, cmdArgs, timeout = 900_000) => {
  const r = spawnSync(cmd, cmdArgs, { cwd: root, encoding: 'utf8', timeout, shell: process.platform === 'win32', maxBuffer: 64 * 1024 * 1024 });
  return { ok: r.status === 0, output: `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? String(r.error) : ''}` };
};
const tail = (text, lines = 40) => text.trim().split('\n').filter((l) => !/^\[\d+:\d+\/\d+\.\d+:(ERROR|WARNING|INFO)/.test(l)).slice(-lines).join('\n');

// 1. Checks: the project's own build, tests and dependency audit.
const checks = [];
if (!args.includes('--no-checks')) {
  const step = (name, cmd, cmdArgs) => {
    process.stdout.write(`check ${name} ... `);
    const r = sh(cmd, cmdArgs);
    console.log(r.ok ? 'pass' : 'FAIL');
    checks.push({ name, ok: r.ok, output: r.ok ? '' : tail(r.output) });
    return r.ok;
  };
  if (step('build', 'npm', ['run', 'build'])) {
    step('tests (node)', 'node', ['scripts/test.mjs', 'node', '--no-build']);
    if (process.env.BUGWATCH_ELECTRON === '1') step('tests (electron)', 'node', ['scripts/test.mjs', 'electron', '--no-build']);
  }
  const audit = sh('npm', ['audit', '--omit=dev', '--audit-level=high']);
  checks.push({ name: 'npm audit (high+)', ok: audit.ok, output: audit.ok ? '' : tail(audit.output, 25) });
}

// 2. Which files to review: the given list, else the next slice of the codebase, so every file gets reviewed in turn.
function sourceFiles(dir, out = []) {
  for (const e of readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) sourceFiles(rel, out);
    else if (/\.(ts|tsx|mjs|cts)$/.test(e.name) && !/\.d\.ts$/.test(e.name)) out.push(rel);
  }
  return out;
}
const all = ['src', 'electron'].flatMap((d) => sourceFiles(d)).sort();
const slices = Math.ceil(all.length / FILES_PER_RUN);
const slice = Math.floor(Date.now() / RUN_EVERY_MS) % slices;
const files = flag('--files')?.split(',').map((f) => f.trim()).filter(Boolean) ?? all.slice(slice * FILES_PER_RUN, (slice + 1) * FILES_PER_RUN);

// 3. AI review, then a second model checks each finding, so the report is not filled with guesses.
const llm = await import(pathToFileURL(path.join(root, 'dist-electron/src/lib/llm.js')).href).catch(() => null);
if (!llm) console.log('dist-electron is missing (build failed?); skipping the AI review');
const used = new Set();

async function ask(system, content, skip = -1) {
  let lastError = '';
  for (let i = 0; i < MODELS.length; i++) {
    if (i === skip) continue;
    const [provider, modelId] = MODELS[i];
    try {
      const r = await llm.streamChat({ provider, modelId, system, messages: [{ role: 'user', content }], key: null, fetch, signal: AbortSignal.timeout(180_000) });
      const text = r.text.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim();
      if (!text) throw new Error('empty reply');
      used.add(`${provider}/${modelId}`);
      return { text, index: i };
    } catch (error) {
      lastError = `${provider}/${modelId}: ${error.message}`;
    }
  }
  throw new Error(`every free model failed; last: ${lastError}`);
}

const REVIEW = `You are a strict senior code reviewer hunting for real bugs in one file of KrytoCode, an Electron + React + TypeScript desktop app.
Report only concrete defects: logic errors, wrong conditions, off-by-one, unhandled promise rejections, race conditions, leaks (listeners, timers, processes),
null/undefined crashes, wrong types at runtime, security holes (path traversal, injection, secrets), broken error handling, accessibility bugs in UI, and small
mistakes like typos in user-facing text or wrong labels. Do not report style, naming, missing comments, or "consider" suggestions.
Answer with a JSON array only, no prose. Each item: {"line": number, "quote": "the exact code on that line", "severity": "bug" | "risk" | "small",
"title": "short", "why": "one or two sentences", "fix": "one sentence"}. If nothing is wrong, answer [].`;
const VERIFY = `You check another reviewer's claim about a TypeScript file. Read the code and decide if the claimed problem is real and reachable.
Answer with JSON only: {"real": true | false, "reason": "one sentence"}.`;

const jsonIn = (text, open, close) => {
  const a = text.indexOf(open);
  const b = text.lastIndexOf(close);
  if (a < 0 || b < a) return null;
  try {
    return JSON.parse(text.slice(a, b + 1));
  } catch {
    return null;
  }
};
const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const fingerprint = (file, title) => `${file}|${norm(title).toLowerCase().replace(/[^a-z0-9 ]/g, '').slice(0, 60)}`;

const findings = [];
const reviewErrors = [];
for (const file of llm ? files : []) {
  if (!existsSync(path.join(root, file))) continue;
  const lines = readFileSync(path.join(root, file), 'utf8').split(/\r?\n/);
  for (let start = 0; start < lines.length; start += CHUNK_LINES) {
    const part = lines.slice(start, start + CHUNK_LINES).map((l, i) => `${start + i + 1}\t${l}`).join('\n');
    const label = `${file} lines ${start + 1}-${Math.min(lines.length, start + CHUNK_LINES)} of ${lines.length}`;
    process.stdout.write(`review ${label} ... `);
    let items;
    let reviewer;
    try {
      const reply = await ask(REVIEW, `${label}\n\n${part}`);
      reviewer = reply.index;
      items = jsonIn(reply.text, '[', ']');
    } catch (error) {
      reviewErrors.push(`${label}: ${error.message}`);
      console.log('error');
      continue;
    }
    let kept = 0;
    for (const item of Array.isArray(items) ? items.slice(0, 10) : []) {
      // The quoted code must really be in the file; this drops invented lines.
      const quote = norm(item?.quote);
      const at = quote ? lines.findIndex((l) => norm(l).includes(quote)) : -1;
      if (at < 0 || !item.title) continue;
      const around = lines.slice(Math.max(0, at - 40), at + 40).map((l, i) => `${Math.max(0, at - 40) + i + 1}\t${l}`).join('\n');
      try {
        const check = await ask(VERIFY, `File ${file}\nClaim at line ${at + 1}: ${item.title}. ${item.why}\n\nCode:\n${around}`, reviewer);
        const verdict = jsonIn(check.text, '{', '}');
        if (verdict?.real !== true) continue;
        findings.push({ file, line: at + 1, severity: ['bug', 'risk', 'small'].includes(item.severity) ? item.severity : 'small', title: norm(item.title), why: norm(item.why), fix: norm(item.fix), reason: norm(verdict.reason), fp: fingerprint(file, item.title) });
        kept++;
      } catch (error) {
        reviewErrors.push(`verify ${file}:${at + 1}: ${error.message}`);
      }
    }
    console.log(`${kept} confirmed`);
  }
}

// 4. Report.
const previous = flag('--previous') && existsSync(flag('--previous')) ? readFileSync(flag('--previous'), 'utf8') : '';
for (const f of findings) f.isNew = !previous.includes(`fp:${f.fp}`);
const failed = checks.filter((c) => !c.ok);
const order = { bug: 0, risk: 1, small: 2 };
findings.sort((a, b) => order[a.severity] - order[b.severity] || a.file.localeCompare(b.file) || a.line - b.line);
const repo = process.env.GITHUB_REPOSITORY;
const sha = process.env.GITHUB_SHA ?? sh('git', ['rev-parse', 'HEAD']).output.trim();
const link = (f) => (repo ? `[${f.file}:${f.line}](https://github.com/${repo}/blob/${sha}/${f.file}#L${f.line})` : `${f.file}:${f.line}`);
const icon = { bug: '🔴 bug', risk: '🟠 risk', small: '🟡 small' };

const out = [];
out.push(`## Bug Watch · ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`);
out.push(`Commit \`${sha.slice(0, 7)}\` · ${failed.length ? `**${failed.length} check(s) failing**` : 'all checks pass'} · ${findings.length} confirmed finding(s), ${findings.filter((f) => f.isNew).length} new`);
if (checks.length) {
  out.push('\n### Checks', '| Check | Result |', '|---|---|', ...checks.map((c) => `| ${c.name} | ${c.ok ? '✅ pass' : '❌ FAIL'} |`));
  for (const c of failed) out.push(`\n<details><summary>${c.name} output</summary>\n\n\`\`\`\n${c.output}\n\`\`\`\n</details>`);
}
out.push(`\n### Findings (reviewed ${files.length} file(s): ${files.map((f) => `\`${f}\``).join(', ')})`);
if (!findings.length) out.push('No confirmed problems in this slice.');
for (const f of findings) {
  out.push(`\n- ${icon[f.severity]}${f.isNew ? ' · 🆕' : ''} **${f.title}** · ${link(f)}`, `  ${f.why}`, `  _Fix:_ ${f.fix}`, `  _Checked by a second model:_ ${f.reason} <!-- fp:${f.fp} -->`);
}
if (reviewErrors.length) out.push(`\n<details><summary>${reviewErrors.length} review error(s)</summary>\n\n${reviewErrors.map((e) => `- ${e}`).join('\n')}\n</details>`);
out.push(`\n<sub>Slice ${slice + 1} of ${slices} · every file is reviewed about every ${Math.round((slices * RUN_EVERY_MS) / 3_600_000)} hours · models: ${[...used].join(', ') || 'none'} · AI findings can still be wrong.</sub>`);

const report = out.join('\n');
writeFileSync(path.join(root, 'bug-watch-report.md'), report);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report}\n`);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `new=${findings.filter((f) => f.isNew).length}\nfailed=${failed.length}\n`);
console.log(`\n${failed.length} failing check(s), ${findings.length} finding(s) → bug-watch-report.md`);
// Streams a model dropped can keep sockets open; the report is written, so end now.
process.exit(0);
