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

/** 默认任务管理器快捷键组合（渲染层格式，`design/0101`）。 */
export const DEFAULT_TASK_MANAGER_SHORTCUT = 'mod+shift+m';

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
  /**
   * 点击「窗口 → 任务管理器」或按下对应菜单加速键时的单实例唤出回调（`design/0101`）。
   */
  onOpenTaskManager?: () => void;
  /**
   * 任务管理器自定义快捷键（渲染层格式如 `'mod+shift+m'`），用于镜像同步原生菜单加速键，
   * 防止硬编码加速键劫持用户改绑；缺省时回退 {@link DEFAULT_TASK_MANAGER_SHORTCUT}。
   */
  taskManagerShortcut?: string;
}

/**
 * 将渲染层快捷键组合字符串（如 `'mod+shift+m'`）转换为 Electron 原生菜单 `Accelerator`（如 `'CmdOrCtrl+Shift+M'`）。
 *
 * @remarks
 * - `'none'` / `'off'` / `'disabled'` 显式表示用户已清空加速键，返回 `undefined`；
 * - 缺省或非法表达式时回退至 `fallback`（默认 `'CmdOrCtrl+Shift+M'`）。
 */
export function comboToElectronAccelerator(
  combo: string | null | undefined,
  fallback: string | undefined = 'CmdOrCtrl+Shift+M',
): string | undefined {
  if (combo === undefined || combo === null) {
    return fallback;
  }
  const trimmed = combo.trim();
  if (!trimmed) {
    return fallback;
  }
  const lowered = trimmed.toLowerCase();
  if (lowered === 'none' || lowered === 'off' || lowered === 'disabled') {
    return undefined;
  }

  // 先处理以 `+` 作为主键的组合（如 `mod++`、`mod+shift++` 或单独 `+`），避免 split('+') 吞掉加号（Carbon P2-1）
  const rawParts: string[] = [];
  if (lowered === '+') {
    rawParts.push('+');
  } else if (lowered.endsWith('++')) {
    const prefix = lowered.slice(0, -2);
    for (const part of prefix.split('+')) {
      const cleaned = part.trim();
      if (cleaned) rawParts.push(cleaned);
    }
    rawParts.push('+');
  } else {
    for (const part of lowered.split('+')) {
      const cleaned = part.trim();
      if (cleaned) rawParts.push(cleaned);
    }
  }
  if (rawParts.length === 0) {
    return fallback;
  }

  const modifiers: string[] = [];
  const seenModifiers = new Set<string>();
  let primaryKey = '';

  const addModifier = (mod: string) => {
    if (!seenModifiers.has(mod)) {
      seenModifiers.add(mod);
      modifiers.push(mod);
    }
  };

  for (const part of rawParts) {
    switch (part) {
      case 'mod':
      case 'cmdorctrl':
        addModifier('CmdOrCtrl');
        break;
      case 'ctrl':
      case 'control':
        addModifier('Control');
        break;
      case 'meta':
      case 'cmd':
      case 'command':
        addModifier(process.platform === 'darwin' ? 'Command' : 'Super');
        break;
      case 'alt':
      case 'option':
        addModifier('Alt');
        break;
      case 'shift':
        addModifier('Shift');
        break;
      default:
        primaryKey = mapPrimaryKeyToElectronAccelerator(part);
        break;
    }
  }

  if (!primaryKey) {
    return fallback;
  }
  return modifiers.length > 0 ? `${modifiers.join('+')}+${primaryKey}` : primaryKey;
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
      submenu: (() => {
        const taskManagerAccelerator = comboToElectronAccelerator(
          options.taskManagerShortcut ?? DEFAULT_TASK_MANAGER_SHORTCUT,
        );
        const taskManagerItem: MenuItemConstructorOptions = {
          label: tMain('nav:menu.taskManager'),
          ...(taskManagerAccelerator ? { accelerator: taskManagerAccelerator } : {}),
          click: () => {
            options.onOpenTaskManager?.();
          },
        };
        return isMac
          ? [
              { role: 'minimize' },
              { role: 'zoom' },
              { type: 'separator' },
              taskManagerItem,
              { type: 'separator' },
              { role: 'front' },
            ]
          : [
              { role: 'minimize' },
              taskManagerItem,
              { type: 'separator' },
              { role: 'close' },
            ];
      })(),
    },
  );

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

// ==============================
// 私有键位到 Electron Accelerator 映射辅助
// ==============================

const SPECIAL_ELECTRON_KEYS: Readonly<Record<string, string>> = {
  space: 'Space',
  enter: 'Return',
  return: 'Return',
  escape: 'Escape',
  esc: 'Escape',
  tab: 'Tab',
  backspace: 'Backspace',
  delete: 'Delete',
  del: 'Delete',
  insert: 'Insert',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  arrowup: 'Up',
  up: 'Up',
  arrowdown: 'Down',
  down: 'Down',
  arrowleft: 'Left',
  left: 'Left',
  arrowright: 'Right',
  right: 'Right',
  '+': 'Plus',
  plus: 'Plus',
  minus: '-',
};

function mapPrimaryKeyToElectronAccelerator(key: string): string {
  if (SPECIAL_ELECTRON_KEYS[key]) {
    return SPECIAL_ELECTRON_KEYS[key]!;
  }
  if (/^[a-z]$/.test(key)) {
    return key.toUpperCase();
  }
  if (/^[0-9]$/.test(key)) {
    return key;
  }
  if (/^f([1-9]|1[0-9]|2[0-4])$/.test(key)) {
    return key.toUpperCase();
  }
  if (/^[,./\\[\];'`=-]$/.test(key)) {
    return key;
  }
  return '';
}
