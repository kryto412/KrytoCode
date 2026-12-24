import { app, ipcMain, type BrowserWindow } from 'electron';
import electronUpdater from 'electron-updater';

const { autoUpdater } = electronUpdater;
const FOUR_HOURS_MS = 4 * 60 * 60 * 1000;

/**
 * Checks GitHub Releases (the `publish` entry in package.json) for a newer version, downloads it in the
 * background and installs it the next time the app quits. The renderer gets `app:update-ready` so it can
 * offer a Restart button. Dev runs (not packaged), macOS and .deb installs skip this.
 */
export function startAutoUpdate(getWindow: () => BrowserWindow | null) {
  ipcMain.handle('app:install-update', () => autoUpdater.quitAndInstall());
  if (!app.isPackaged) return;
  // macOS only installs updates for signed apps, and a .deb would ask for the admin password on every quit.
  if (process.platform === 'darwin' || (process.platform === 'linux' && !process.env.APPIMAGE)) return;

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('update-downloaded', (info) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send('app:update-ready', info.version);
  });
  // No network or no release yet is normal; never let it surface as a crash.
  autoUpdater.on('error', (error) => console.warn('[updater]', error.message));
  const check = () => void autoUpdater.checkForUpdates().catch((error: Error) => console.warn('[updater]', error.message));
  check();
  setInterval(check, FOUR_HOURS_MS).unref();
}
