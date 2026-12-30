'use strict';
const path = require('path');
const { app, BrowserWindow, Menu, dialog, shell } = require('electron');

// Load .env from UniRide/ if present (so desktop & web share the same hosted API URL)
require('../backend/config');

const hostedApiBase = process.env.UNIRIDE_API_BASE_URL ||
  (process.env.API_BASE_URL && !/localhost|127\.0\.0\.1/.test(process.env.API_BASE_URL) ? process.env.API_BASE_URL : '');

let origin = process.env.UNIRIDE_HOSTED_URL || '';
let usingHosted = false;

if (origin) {
  origin = origin.replace(/\/$/, '');
  usingHosted = true;
} else if (hostedApiBase) {
  origin = new URL(hostedApiBase).origin;
  process.env.UNIRIDE_API_BASE_URL = hostedApiBase.replace(/\/$/, '');
  usingHosted = true;
}

// Local dev fallback: keep local data in app-data folder and start/reuse local Express server
let localServer = null;
if (!usingHosted) {
  process.env.UNIRIDE_DATA_DIR = app.getPath('userData');
  localServer = require('../backend/server');
  origin = `http://localhost:${localServer.port}`;
  process.env.UNIRIDE_API_BASE_URL = `${origin}/api/v1`;
}

// Reuse the backend if "npm run dev" already started it
async function ensureServer() {
  if (usingHosted) return;
  try {
    await localServer.start();
  } catch (e) {
    if (e.code !== 'EADDRINUSE') throw e;
    const health = await (await fetch(`${origin}/api/v1/health`)).json();
    if (health.app !== 'uniride') throw e;
  }
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    title: 'UniRide',
    icon: path.join(__dirname, 'icon.png'),
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, 'preload.js')
    }
  });
  win.once('ready-to-show', () => win.show());

  // Outside links open in the normal browser
  const openOutside = (url) => { if (url.startsWith('https://')) shell.openExternal(url); };
  win.webContents.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin !== origin) { event.preventDefault(); openOutside(url); }
  });

  // Show a clear retry dialog if the hosted API is temporarily unreachable
  win.webContents.on('did-fail-load', (event, code, desc) => {
    if (code === -3) return; // aborted navigation
    const choice = dialog.showMessageBoxSync(win, {
      type: 'error',
      title: 'UniRide could not connect',
      message: `Unable to load ${origin} (${desc}).`,
      buttons: ['Retry', 'Quit'],
      defaultId: 0
    });
    if (choice === 0) win.loadURL(`${origin}/login.html`);
    else app.quit();
  });

  win.loadURL(`${origin}/login.html`);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) { win.restore(); win.focus(); }
  });
  app.whenReady().then(async () => {
    // macOS shows the dock icon instead of the window icon
    if (app.dock) app.dock.setIcon(path.join(__dirname, 'icon.png'));
    // macOS needs its menu for Cmd+C, Cmd+V and Cmd+Q
    if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
    try {
      await ensureServer();
      createWindow();
    } catch (e) {
      dialog.showErrorBox('UniRide could not start', e.message);
      app.quit();
    }
  });
  app.on('window-all-closed', () => app.quit());
}
