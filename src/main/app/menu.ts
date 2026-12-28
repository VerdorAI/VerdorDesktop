/**
 * `[Main]` 原生操作系统应用菜单与全局编辑/窗口快捷键安装模块（`design/0080`）。
 *
 * @remarks
 * 根据当前运行平台构建 macOS 或 Windows/Linux 原生菜单栏，所有可见菜单文案经主进程 i18n
 * 热切换字典渲染，支持语言变更时重建菜单。
 */

import { app, Menu, type MenuItemConstructorOptions } from 'electron';
import { tMain } from '../i18n';
import type { WindowManager } from './window-manager';

// ==============================
// 导出菜单配置接口与安装函数
// ==============================

/**
 * `[Main]` 安装原生操作系统应用菜单所需配置项。
 */
export interface ApplicationMenuOptions {
  /** 主进程窗口管理器，用于响应菜单项及全局快捷键对主窗口的聚焦或重建。 */
  windowManager: WindowManager;
  /**
   * 键盘快捷键（`Command+Q` / `Ctrl+Q`）经原生菜单触发时的防误触兜底回调；
   * 未提供时回退为直接调用 `app.quit()`。
   */
  onQuitAccelerator?: () => void;
  /**
   * 用户通过鼠标显式点击菜单「退出」项时的直接退出回调；
   * 未提供时默认调用 `app.quit()`。
   */
  onDirectQuit?: () => void;
}

/**
 * `[Main]` 安装原生操作系统应用菜单及标准编辑、视图与窗口快捷键。
 *
 * @remarks
 * 跨平台菜单结构差异：
 * - 在 macOS（`darwin`）上，系统顶部菜单栏首个条目必须为应用主菜单（包含 `about`、`services`、
 *   `hide`/`hideOthers`/`unhide` 与 `quit`），`Edit` 菜单追加 `pasteAndMatchStyle`，`File` 仅关闭窗口
 *   （`close`），`Window` 提供 `zoom` 与 `front`；
 * - 在 Windows / Linux 上无顶栏应用主菜单，由 `File` 菜单承载 `quit` 退出入口，并绑定标准化剪贴板角色；
 * - 全平台统一注册 `CmdOrCtrl+Shift+Z` 快捷键用于快速聚焦或拉起主工作台窗口。
 *
 * @param options - 包含 {@link WindowManager} 实例的菜单配置
 */
export function setupApplicationMenu(options: ApplicationMenuOptions): void {
  // macOS 强制将首个菜单作为系统级应用菜单，且文件关闭与窗口角色语义与 Win/Linux 不同
  const isMac = process.platform === 'darwin';
  const appName = app.name || tMain('common:app.windowTitle');
  const triggerDirectQuit = () => {
    if (options.onDirectQuit) {
      options.onDirectQuit();
      return;
    }
    app.quit();
  };
  const quitMenuItem: MenuItemConstructorOptions = {
    label: isMac ? tMain('nav:menu.quitApp', { appName }) : tMain('nav:menu.quit'),
    accelerator: isMac ? 'Command+Q' : 'Ctrl+Q',
    click: (_menuItem, _focusedWindow, event) => {
      if (event?.triggeredByAccelerator && options.onQuitAccelerator) {
        options.onQuitAccelerator();
        return;
      }
      triggerDirectQuit();
    },
  };

  const template: MenuItemConstructorOptions[] = [];

  if (isMac) {
    template.push({
      label: appName,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        quitMenuItem,
      ],
    });
  }

  template.push(
    {
      label: tMain('nav:menu.file'),
      submenu: [
        {
          label: tMain('nav:menu.focusMainWindow'),
          accelerator: 'CmdOrCtrl+Shift+Z',
          click: () => {
            options.windowManager.focusOrCreateMainWindow();
          },
        },
        { type: 'separator' },
        isMac ? { role: 'close' } : quitMenuItem,
      ],
    },
    {
      label: tMain('nav:menu.edit'),
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        ...(isMac
          ? [{ role: 'pasteAndMatchStyle' as const }, { role: 'selectAll' as const }]
          : [{ role: 'delete' as const }, { type: 'separator' as const }, { role: 'selectAll' as const }]),
      ],
    },
    {
      label: tMain('nav:menu.view'),
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: tMain('nav:menu.window'),
      submenu: isMac
        ? [
            { role: 'minimize' },
            { role: 'zoom' },
            { type: 'separator' },
            { role: 'front' },
          ]
        : [{ role: 'minimize' }, { role: 'close' }],
    },
  );

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}
