'use strict';

/**
 * 在真实 Chromium（Electron 无 preload 运行态）中启动纯静态 Web 浏览外壳。
 *
 * 关键隔离约束：
 * - 故意省略 `preload` 配置，确保渲染进程中 `window.zephyr === undefined`；
 * - 强制开启 `contextIsolation: true`、`nodeIntegration: false` 与 `sandbox: true`。
 *
 * 本脚本专供 `tests/e2e/` 端到端测试加载 `dist/renderer/` 构建产物并通过 CDP 巡检页面状态。
 */
const { app, BrowserWindow } = require('electron');

// ==============================
// 命令行参数解析与窗口启动
// ==============================

/**
 * 从 `process.argv` 解析形如 `--<name>=<value>` 的启动参数。
 *
 * @param {string} name - 参数名（不含 `--` 前缀）
 * @param {string} fallback - 未匹配到参数时的默认值
 * @returns {string} 解析得到的参数值
 */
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
