'use strict';

/**
 * Pure static-Web browser shell launched inside real Chromium via Electron.
 * Critically:
 * - NO preload script (`preload` omitted) -> `window.zephyr === undefined`
 * - `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`
 * Used exclusively by Wave 4 E2E verification to exercise the real `dist/renderer/`
 * production bundle in an isolated browser environment with CDP inspection.
 */
const { app, BrowserWindow } = require('electron');

function parseArg(name, fallback) {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
}

const targetUrl = parseArg('e2e-url', 'about:blank');
const width = Number.parseInt(parseArg('e2e-width', '1440'), 10) || 1440;
const height = Number.parseInt(parseArg('e2e-height', '900'), 10) || 900;

app.whenReady().then(() => {
  const win = new BrowserWindow({
    width,
    height,
    show: true,
    backgroundColor: '#21211f',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.loadURL(targetUrl).catch((err) => {
    console.error('[e2e-pure-web-shell] failed to load URL:', err);
    app.exit(1);
  });
});

app.on('window-all-closed', () => {
  app.quit();
});
