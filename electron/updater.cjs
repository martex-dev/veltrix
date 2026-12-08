/**
 * Updates for the installed app (Windows installer, GitHub releases).
 *
 * A newer version is downloaded in the background and installed when the app is closed, or at once
 * when the user asks for it. The app never restarts by itself: a trading screen must not go away.
 * Copies that were not installed (npm run desktop, the portable folder) have no app-update.yml and
 * are left alone.
 */
const { app, ipcMain, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const EVERY = 4 * 3600_000;

/** status: off · idle · checking · latest · downloading · ready · error */
let state = { status: 'off', current: app.getVersion(), version: null, percent: 0, message: '' };
let updater = null;

function set(next) {
  state = { ...state, ...next };
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('veltrix:update', state);
}

async function check() {
  if (!updater || ['checking', 'downloading', 'ready'].includes(state.status)) return state;
  try {
    await updater.checkForUpdates();
  } catch (e) {
    set({ status: 'error', message: String((e && e.message) || e).split('\n')[0] });
  }
  return state;
}

function start(origin) {
  const fromApp = (e) => {
    try {
      return new URL(e.senderFrame.url).origin === origin;
    } catch {
      return false;
    }
  };
  ipcMain.handle('veltrix:update-state', (e) => (fromApp(e) ? state : null));
  ipcMain.handle('veltrix:update-check', (e) => (fromApp(e) ? check() : null));
  ipcMain.handle('veltrix:update-install', (e) => {
    if (fromApp(e) && state.status === 'ready') setImmediate(() => updater.quitAndInstall(true, true));
  });

  if (!app.isPackaged || process.env.VELTRIX_NO_UPDATE || !fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'))) return;
  updater = require('electron-updater').autoUpdater;
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.on('checking-for-update', () => set({ status: 'checking', message: '' }));
  updater.on('update-not-available', () => set({ status: 'latest' }));
  updater.on('update-available', (i) => set({ status: 'downloading', version: i.version, percent: 0 }));
  updater.on('download-progress', (p) => set({ status: 'downloading', percent: Math.floor(p.percent) }));
  updater.on('update-downloaded', (i) => set({ status: 'ready', version: i.version, percent: 100 }));
  updater.on('error', (e) => set({ status: 'error', message: String((e && e.message) || e).split('\n')[0] }));
  set({ status: 'idle' });
  setTimeout(check, 5_000);
  setInterval(check, EVERY);
}

module.exports = { start };
