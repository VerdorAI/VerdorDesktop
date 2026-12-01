import { app, BrowserWindow } from 'electron';
import path from 'node:path';
import { ConnectionManager } from './connection-manager';
import { registerZephyrIpc } from './ipc';

let mainWindow: BrowserWindow | null = null;
let connectionManager: ConnectionManager | null = null;
let isShuttingDown = false;

function createMainWindow(): BrowserWindow {
  const preloadPath = path.join(__dirname, '../preload/index.cjs');

  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 680,
    title: '幽篁 · Zephyr',
    backgroundColor: '#0b1111',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: process.platform === 'darwin' ? { x: 14, y: 14 } : undefined,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const devUrl = process.env.ZEPHYR_RENDERER_URL?.trim();
  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    const rendererIndex = path.join(__dirname, '../renderer/index.html');
    void win.loadFile(rendererIndex);
  }

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  return win;
}

app.whenReady().then(() => {
  connectionManager = new ConnectionManager();
  registerZephyrIpc(connectionManager);
  mainWindow = createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', (event) => {
  if (isShuttingDown || !connectionManager) {
    return;
  }
  event.preventDefault();
  isShuttingDown = true;
  void connectionManager
    .shutdown()
    .catch(() => {
      // ignore teardown errors on quit
    })
    .finally(() => {
      app.quit();
    });
});
