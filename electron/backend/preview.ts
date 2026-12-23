// Shows the user's site beside the chat: serves plain pages itself, or runs the project's own dev command.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, watch, type FSWatcher } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { PreviewPlan, PreviewState } from '../../src/types/ipc.js';
import { killTree, OWN_GROUP } from './killTree.js';
import { failingLines, packageManager } from './verify.js';

const READY_MS = 60_000;
const INSTALL_MS = 10 * 60_000;
/** How long an address that answers with something other than a page waits for one that does. */
const PAGE_GRACE_MS = 3_000;
const SCRIPTS = ['dev', 'start', 'serve'];
const PAGE_FOLDERS = ['', 'public', 'docs', 'dist'];
/** These load a changed page again themselves. */
const RELOADERS = ['vite', 'next', 'nuxt', 'astro', 'react-scripts', 'webpack-dev-server', 'parcel', '@angular/cli', '@sveltejs/kit', '@11ty/eleventy', 'browser-sync', 'live-server'];
export const WEB_FILE = /\.(html?|css|scss|[cm]?[jt]sx?|vue|svelte|php|ejs|hbs|pug|svg|png|jpe?g|webp|gif|avif)$/i;
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.avif': 'image/avif', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.txt': 'text/plain; charset=utf-8',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.wasm': 'application/wasm', '.pdf': 'application/pdf',
};

const isFile = (file: string) => statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;

/** How this project's site can be shown, or null when it has none. */
export function detectPreview(workspaceDir: string): PreviewPlan | null {
  const dir = path.resolve(workspaceDir);
  try {
    const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as { scripts?: Record<string, unknown>; dependencies?: object; devDependencies?: object };
    const script = SCRIPTS.find((name) => typeof pkg.scripts?.[name] === 'string' && (pkg.scripts[name] as string).trim());
    if (script) {
      const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
      const pm = packageManager(dir);
      const installs = deps.length > 0 && !existsSync(path.join(dir, 'node_modules'));
      return { kind: 'command', command: `${installs ? `${pm} install && ` : ''}${pm} run ${script}`, installs, reloadsItself: deps.some((d) => RELOADERS.includes(d)) };
    }
  } catch {
    // no package.json, or one that cannot be read: look for pages instead
  }
  const root = PAGE_FOLDERS.find((folder) => isFile(path.join(dir, folder, 'index.html')));
  if (root !== undefined) return { kind: 'static', root, page: 'index.html' };
  try {
    const page = readdirSync(dir).find((name) => /\.html?$/i.test(name) && !name.startsWith('.'));
    return page ? { kind: 'static', root: '', page } : null;
  } catch {
    return null;
  }
}

/** The address of a site on this computer in one line of a dev server's output. */
export function addressIn(line: string): string | null {
  const text = line.replace(ANSI, '');
  const [, scheme, host, port = '', rest = '/'] = /\b(https?):\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(:\d{2,5})?(?![\w.:-])(\/[^\s"'<>)\]]*)?/i.exec(text) ?? [];
  if (scheme) return `${scheme.toLowerCase()}://${host === '127.0.0.1' ? host : 'localhost'}${port}${rest}`;
  // "Port 5173 is in use, trying another one": that is somebody else's site.
  if (/\bin use\b|\balready\b|EADDRINUSE/i.test(text)) return null;
  const only = /\bport\b\D{0,12}(\d{4,5})\b/i.exec(text) ?? /\blistening\b[^\d\n]{0,12}:(\d{4,5})\b/i.exec(text);
  return only ? `http://localhost:${only[1]}/` : null;
}

/**
 * Serves one folder to this computer only. Hidden files, and links that lead out of the folder, are not served.
 * `instead` swaps files by their name in the folder for another copy, or hides them when it is null.
 */
export function serveFolder(root: string, instead = new Map<string, string | null>()): Promise<http.Server> {
  const real = realpathSync(root);
  const nameKey = (name: string) => (process.platform === 'win32' ? name.toLowerCase() : name);
  const swapped = new Map([...instead].map(([name, file]) => [nameKey(name), file]));
  const find = (target: string): { file: string; name: string } | null => {
    try {
      const wanted = decodeURIComponent(target.split(/[?#]/)[0]).replace(/\\/g, '/');
      if (wanted.includes('\0') || wanted.split('/').some((part) => part.startsWith('.') || part.includes(':'))) return null;
      const name = wanted.split('/').filter(Boolean).join('/');
      for (const candidate of [name, name ? `${name}/index.html` : 'index.html']) {
        const copy = swapped.get(nameKey(candidate));
        if (copy !== undefined) return copy && isFile(copy) ? { file: copy, name: candidate } : null;
      }
      let file = path.join(real, wanted);
      if (statSync(file).isDirectory()) file = path.join(file, 'index.html');
      file = realpathSync(file);
      return file.startsWith(real + path.sep) && isFile(file) ? { file, name: file } : null;
    } catch {
      return null;
    }
  };
  const server = http.createServer((req, res) => {
    const { port } = server.address() as { port: number };
    // Another site's name can be pointed at 127.0.0.1 to read these files, so only the real address is answered.
    if (req.headers.host !== `127.0.0.1:${port}` && req.headers.host !== `localhost:${port}`) return void res.writeHead(403).end();
    if (req.method !== 'GET' && req.method !== 'HEAD') return void res.writeHead(405).end();
    const found = find(req.url ?? '/');
    if (!found) return void res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('This file is not in the project.');
    try {
      const body = readFileSync(found.file);
      res.writeHead(200, { 'content-type': TYPES[path.extname(found.name).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      res.writeHead(500).end();
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

interface Run {
  child?: ChildProcess;
  server?: http.Server;
  watcher?: FSWatcher;
}

/** Runs at most one preview at a time and reports every change of its state. */
export class PreviewServer {
  state: PreviewState = { state: 'off', version: 0 };
  private run: Run | null = null;
  private version = 0;
  private readyMs: number;

  constructor(private onChange: (state: PreviewState) => void, { readyMs = READY_MS } = {}) {
    this.readyMs = readyMs;
  }

  private set(next: Omit<PreviewState, 'version'>): void {
    this.state = { ...next, version: ++this.version };
    this.onChange(this.state);
  }

  /** Settles once the site is shown, has failed or was stopped; `state` says which. */
  async start(workspaceDir: string): Promise<void> {
    const dir = path.resolve(workspaceDir);
    if (!existsSync(dir)) throw new Error('Workspace folder does not exist');
    const plan = detectPreview(dir);
    if (!plan) throw new Error('This project has no page to show yet');
    this.end();
    const run: Run = (this.run = {});
    if (plan.kind === 'command') return this.runCommand(run, workspaceDir, dir, plan);
    const root = path.join(dir, plan.root);
    const server = await serveFolder(root);
    if (this.run !== run) return void server.close();
    run.server = server;
    this.watch(run, root);
    this.set({ dir: workspaceDir, state: 'running', url: `http://127.0.0.1:${(server.address() as { port: number }).port}/${encodeURIComponent(plan.page)}` });
  }

  stop(): void {
    this.end();
    if (this.state.state !== 'off') this.set({ state: 'off' });
  }

  private end(): void {
    const run = this.run;
    this.run = null;
    if (!run) return;
    run.watcher?.close();
    run.server?.close();
    run.server?.closeAllConnections();
    if (run.child) killTree(run.child);
  }

  private async runCommand(run: Run, workspaceDir: string, dir: string, plan: Extract<PreviewPlan, { kind: 'command' }>): Promise<void> {
    const { command } = plan;
    this.set({ dir: workspaceDir, state: 'starting', command });
    // BROWSER=none keeps the command from opening its own window. Its input stays open: some dev servers quit when it ends.
    const child = spawn(command, { cwd: dir, shell: true, windowsHide: true, env: { ...process.env, BROWSER: 'none', FORCE_COLOR: '0', NO_COLOR: '1' }, ...OWN_GROUP });
    run.child = child;
    const found = new Set<string>();
    let output = '';
    let rest = '';
    let over: string | null = null;
    const read = (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      output = (output + text).slice(-60_000);
      const lines = (rest + text).split(/\r?\n/);
      rest = lines.pop()!;
      for (const line of lines) {
        const address = addressIn(line);
        if (address) found.add(address);
      }
      const last = lines.map((l) => l.replace(ANSI, '').trim()).filter(Boolean).pop();
      if (last && this.run === run && this.state.state === 'starting') this.set({ ...this.state, line: last.slice(0, 160) });
    };
    child.stdin.on('error', () => {});
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    const fail = (reason: string) => {
      if (this.run !== run) return;
      this.end();
      this.set({ dir: workspaceDir, state: 'failed', command, errors: [reason, ...failingLines(output).filter((line) => !line.includes('node:internal/'))].slice(0, 12) });
    };
    child.on('error', (error) => (over = error.message));
    child.on('close', (code) => {
      over ??= code ? `The command stopped with exit code ${code}.` : 'The command ended without starting a site.';
      if (this.state.state === 'running') fail(over);
    });
    const deadline = Date.now() + this.readyMs + (plan.installs ? INSTALL_MS : 0);
    let other: { url: string; since: number } | null = null;
    while (this.run === run) {
      if (over) return fail(over);
      let url: string | null = null;
      // A project can start several servers: a page is shown before, say, its API.
      for (const address of found) {
        const answer = await fetch(address, { signal: AbortSignal.timeout(2_000) }).then((r) => (void r.body?.cancel(), r.headers.get('content-type') ?? ''), () => null);
        if (answer === null) continue;
        if (/html/i.test(answer)) {
          url = address;
          break;
        }
        other ??= { url: address, since: Date.now() };
      }
      if (this.run !== run) return;
      if (!url && other && Date.now() - other.since > PAGE_GRACE_MS) url = other.url;
      if (url && !over) {
        if (!plan.reloadsItself) this.watch(run, dir);
        return this.set({ dir: workspaceDir, state: 'running', url, command });
      }
      if (Date.now() > deadline) return fail(`The command did not give an address within ${Math.round((this.readyMs + (plan.installs ? INSTALL_MS : 0)) / 1000)} seconds.`);
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  /** Asks for the page again a moment after a web file was saved. */
  private watch(run: Run, root: string): void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      run.watcher = watch(root, { recursive: true }, (_event, name) => {
        const parts = String(name ?? '').split(/[\\/]/);
        if (!WEB_FILE.test(parts.at(-1)!) || parts.some((p) => p.startsWith('.') || p === 'node_modules')) return;
        clearTimeout(timer);
        timer = setTimeout(() => {
          if (this.run === run && this.state.state === 'running') this.set({ ...this.state });
        }, 200);
      });
      run.watcher.on('error', () => run.watcher?.close());
    } catch {
      // Not possible on this drive: the reload button still works.
    }
  }
}
