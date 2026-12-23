// Pictures of the user's site before and after a change, for the review.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import { app, BrowserWindow, type NativeImage } from 'electron';
import type { ChangePictures, PreviewState } from '../../src/types/ipc.js';
import type { CheckpointManager } from './checkpoints.js';
import { detectPreview, serveFolder, WEB_FILE } from './preview.js';

const WIDTH = 780;
const HEIGHT = 520;
const LOAD_MS = 8_000;
const SETTLE_MS = 350;

/** Loads a page out of sight and photographs it. The page gets no access to the app, no saved data and no permissions. */
async function photograph(url: string): Promise<NativeImage | null> {
  const win = new BrowserWindow({
    show: false,
    width: WIDTH,
    height: HEIGHT,
    useContentSize: true,
    webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, disableDialogs: true, backgroundThrottling: false, partition: 'pictures' },
  });
  const { webContents } = win;
  const { session } = webContents;
  session.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
  session.setPermissionCheckHandler(() => false);
  session.removeAllListeners('will-download');
  session.on('will-download', (event) => event.preventDefault());
  webContents.setAudioMuted(true);
  webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  webContents.on('will-navigate', (event) => {
    if (new URL(event.url).origin !== new URL(url).origin) event.preventDefault();
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('The page took too long')), LOAD_MS)));
    await Promise.race([win.loadURL(url), late]);
    await new Promise((r) => setTimeout(r, SETTLE_MS)); // fonts, and scripts that draw the page
    const picture = await Promise.race([webContents.capturePage(), late]);
    return picture.isEmpty() ? null : picture;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    if (!win.isDestroyed()) win.destroy();
  }
}

const same = (a: NativeImage, b: NativeImage) => a.toBitmap().equals(b.toBitmap());
const dataUrl = (picture: NativeImage) => picture.toDataURL();
const pageOf = (server: http.Server, page: string) => `http://127.0.0.1:${(server.address() as { port: number }).port}/${page.split('/').map(encodeURIComponent).join('/')}`;

export class Pictures {
  private seen = new Set<string>();

  constructor(private checkpoints: CheckpointManager, private preview: () => PreviewState) {}

  private running(workspaceDir: string): string | null {
    const { state, dir, url } = this.preview();
    return state === 'running' && url && dir && path.resolve(dir) === path.resolve(workspaceDir) ? url : null;
  }

  private file = (workspaceDir: string, messageId: number) => path.join(this.checkpoints.dirFor(workspaceDir, messageId), 'before.png');

  /**
   * Call before a reply first changes a file. A site that needs its own command can only be photographed while it
   * runs, so its "before" is taken now. Plain pages need nothing: their old files are in the checkpoint.
   */
  async beforeChange(workspaceDir: string, messageId: number): Promise<void> {
    const key = `${path.resolve(workspaceDir)}|${messageId}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    const url = this.running(workspaceDir);
    if (!url || detectPreview(workspaceDir)?.kind !== 'command') return;
    const picture = await photograph(url);
    if (picture && existsSync(this.checkpoints.dirFor(workspaceDir, messageId))) writeFileSync(this.file(workspaceDir, messageId), picture.toPNG());
  }

  /** Both pictures, `same` when the page looks alike, or null when this project or change has none. */
  async forReview(workspaceDir: string, messageId: number): Promise<ChangePictures | null> {
    if (!app.isReady()) return null;
    const plan = detectPreview(workspaceDir);
    const before = this.checkpoints.before(workspaceDir, messageId);
    if (!plan || ![...before.keys()].some((name) => WEB_FILE.test(name))) return null;

    if (plan.kind === 'command') {
      const url = this.running(workspaceDir);
      const file = this.file(workspaceDir, messageId);
      if (!url || !existsSync(file)) return null;
      const now = await photograph(url);
      if (!now) return null;
      const png = now.toPNG();
      const old = readFileSync(file);
      return png.equals(old) ? { same: true } : { before: `data:image/png;base64,${old.toString('base64')}`, after: dataUrl(now) };
    }

    // Names in a checkpoint start at the project; the site starts at its own folder.
    const inside = new Map([...before].flatMap(([name, file]) => (!plan.root ? [[name, file] as const] : name.startsWith(`${plan.root}/`) ? [[name.slice(plan.root.length + 1), file] as const] : [])));
    const root = path.join(path.resolve(workspaceDir), plan.root);
    // A changed page is the one to show; otherwise the front page.
    const page = [...inside.keys()].includes(plan.page) ? plan.page : [...inside].find(([name, file]) => /\.html?$/i.test(name) && file && existsSync(path.join(root, name)))?.[0] ?? plan.page;
    const servers = await Promise.all([serveFolder(root, inside), serveFolder(root)]);
    try {
      const [old, now] = await Promise.all(servers.map((server) => photograph(pageOf(server, page))));
      if (!old || !now) return null;
      return same(old, now) ? { same: true } : { before: dataUrl(old), after: dataUrl(now) };
    } finally {
      for (const server of servers) {
        server.close();
        server.closeAllConnections();
      }
    }
  }
}
