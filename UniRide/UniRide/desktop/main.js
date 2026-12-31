'use strict';
const path = require('path');
const { app, BrowserWindow, Menu, dialog, shell } = require('electron');

// Keep local data in the user's app-data folder, not inside the program
process.env.UNIRIDE_DATA_DIR = app.getPath('userData');
const server = require(app.isPackaged
  ? path.join(process.resourcesPath, 'backend', 'server')
  : '../backend/server');
const origin = `http://localhost:${server.port}`;

// Reuse the backend if "npm run dev" already started it
async function ensureServer() {
  try {
    await server.start();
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
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  win.once('ready-to-show', () => win.show());

  // Outside links open in the normal browser
  const openOutside = (url) => { if (url.startsWith('https://')) shell.openExternal(url); };
  win.webContents.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin !== origin) { event.preventDefault(); openOutside(url); }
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
