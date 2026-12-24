import { app, BrowserWindow, globalShortcut, screen, shell } from 'electron';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { QuickAskPayload } from '../src/types/ipc.js';
import { registerIpc } from './ipc.js';
import { startAutoUpdate } from './updater.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const indexHtml = path.join(here, '../../dist/index.html');
const preloadPath = path.join(here, 'preload.cjs');

let mainWin: BrowserWindow | null = null;
let quickWin: BrowserWindow | null = null;
let activeShortcut = 'Alt+Space';

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1080,
    minHeight: 640,
    backgroundColor: '#18191b',
    autoHideMenuBar: true,
    title: 'KrytoCode',
    titleBarStyle: 'hidden',
    // macOS keeps its three round buttons at the top left; Windows and Linux draw theirs over the top right corner.
    ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 16, y: 15 } } : { titleBarOverlay: { color: '#1c1c1c', symbolColor: '#ededed', height: 43 } }),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      additionalArguments: [`--kc-language=${app.getPreferredSystemLanguages()[0] ?? ''}`],
      preload: preloadPath,
    },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.on('closed', () => {
    if (mainWin !== win) return;
    mainWin = null;
    // The hidden Quick Ask window would otherwise keep the app running with nothing on screen.
    if (process.platform !== 'darwin') app.quit();
  });
  void win.loadFile(indexHtml);
  mainWin = win;
  return win;
}

/** Keeps the native caption buttons in sync with the active theme. */
function setTitlebarTheme(color: string, symbolColor: string) {
  if (process.platform === 'darwin' || !mainWin || mainWin.isDestroyed()) return;
  mainWin.setBackgroundColor(color);
  mainWin.setTitleBarOverlay({ color, symbolColor, height: 43 });
}

function createQuickAskWindow(): BrowserWindow {
  const display = screen.getPrimaryDisplay().workArea;
  const width = 680;
  const height = 420;
  const x = Math.round(display.x + (display.width - width) / 2);
  const y = Math.round(display.y + Math.max(80, display.height * 0.18));

  const win = new BrowserWindow({
    width,
    height,
    x,
    y,
    frame: false,
    transparent: true,
    resizable: false,
    movable: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    title: 'KrytoCode Quick-Ask',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: preloadPath,
    },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.on('blur', () => {
    if (win.isVisible()) win.hide();
  });
  win.on('closed', () => {
    if (quickWin === win) quickWin = null;
  });
  void win.loadFile(indexHtml, { query: { quickAsk: '1' } });
  quickWin = win;
  return win;
}

function toggleQuickAsk() {
  const win = quickWin && !quickWin.isDestroyed() ? quickWin : createQuickAskWindow();
  if (win.isVisible()) {
    win.hide();
  } else {
    const display = screen.getPrimaryDisplay().workArea;
    const [w] = win.getSize();
    win.setPosition(Math.round(display.x + (display.width - w) / 2), Math.round(display.y + Math.max(80, display.height * 0.18)));
    win.show();
    win.focus();
  }
}

function registerQuickAskShortcut(accelerator: string): { ok: boolean; error?: string } {
  globalShortcut.unregisterAll();
  const clean = accelerator.trim();
  if (!clean || clean.toLowerCase() === 'off' || clean.toLowerCase() === 'disabled') {
    activeShortcut = '';
    return { ok: true };
  }
  try {
    const ok = globalShortcut.register(clean, toggleQuickAsk);
    if (!ok) return { ok: false, error: `Could not register ${clean} (already in use)` };
    activeShortcut = clean;
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

const SIX_HOURS_MS = 6 * 60 * 60 * 1000;

function showMainWindow(): BrowserWindow {
  const win = mainWin && !mainWin.isDestroyed() ? mainWin : createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  return win;
}

// A second copy cannot open the first one's chats and settings, so it hands over and quits.
const isFirstCopy = app.requestSingleInstanceLock();
if (!isFirstCopy) app.quit();
app.on('second-instance', () => {
  if (app.isReady()) showMainWindow();
});

app.whenReady().then(() => {
  if (!isFirstCopy) return;
  app.setAppUserModelId('com.krytocode.app'); // Windows shows notifications only for a known app id
  const { refresh, unloadLocal } = registerIpc({
    dataDir: app.getPath('userData'),
    appUrl: pathToFileURL(indexHtml).href,
    setTitlebarTheme,
    quickAsk: {
      hide: () => quickWin?.hide(),
      openInMain: (payload: QuickAskPayload) => {
        quickWin?.hide();
        const win = showMainWindow();
        if (win.webContents.isLoading()) {
          win.webContents.once('did-finish-load', () => win.webContents.send('quick-ask:continue', payload));
        } else {
          win.webContents.send('quick-ask:continue', payload);
        }
      },
      setShortcut: (accelerator: string) => registerQuickAskShortcut(accelerator),
    },
  });
  createWindow();
  createQuickAskWindow();
  startAutoUpdate(() => mainWin);
  registerQuickAskShortcut(activeShortcut);
  void refresh(); // detect Ollama and sync model lists without delaying the window
  setInterval(() => void refresh(), SIX_HOURS_MS).unref();
  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    void unloadLocal();
  });
  // macOS keeps the app running after its window closes; the Dock icon brings it back. Quick Ask is always open, so counting windows is not enough.
  app.on('activate', () => void showMainWindow());
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
