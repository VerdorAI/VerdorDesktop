/**
 * `[Main]` 桌面主窗口创建、几何恢复、沙盒隔离与防抖落盘控制器。
 *
 * @remarks
 * 对应设计与规范见 `spec/0004`、`design/0001`、`design/0007` 与 `design/0013`。
 */

import {
  app,
  BrowserWindow,
  dialog,
  nativeTheme,
  screen,
  shell,
  type BrowserWindowConstructorOptions,
} from 'electron';
import path from 'node:path';
import { IPC_EVENTS } from '../../shared/contracts/channels';
import type {
  WindowFullscreenEvent,
  WindowMaximizedEvent,
  WindowVisibilityEvent,
} from '../../shared/contracts/desktop-api';
import type { BrowserSurfaceManager } from '../browser';
import { OverlayPortalManager } from '../browser/overlay-portal-manager';
import {
  BROWSER_PILL_PORTAL_WINDOW_NAME,
  OVERLAY_PORTAL_WINDOW_NAME,
} from '../../shared/types/browser';
import {
  DEFAULT_COLOR_PALETTE,
  isColorPalette,
  type ColorPalette,
} from '../../shared/types/preferences';
import type { DesktopStore, WindowBoundsState } from '../storage/desktop-store';
import type { DesktopRuntimeProfile } from './runtime-isolation';
import { tMain } from '../i18n';
import { logMainError, logMainInfo, logMainWarn } from './logger';
import { resolveAppResourceIconPath } from './resource-icons';

// ==============================
// 导出窗口配置接口与窗口管理器
// ==============================

/**
 * `[Main]` {@link WindowManager} 初始化所需的存储与路径配置。
 */
export interface WindowManagerOptions {
  /** 桌面端本地存储实例，用于读取及防抖保存主窗口尺寸与屏幕坐标。 */
  store: DesktopStore;

  /** 主窗口关闭时回收原生浏览器预览。 */
  browserSurfaces?: BrowserSurfaceManager;

  /** 可选自定义同进程透明子窗口 Portal 管理器（省略时自动内置单实例）。 */
  overlayPortal?: OverlayPortalManager;

  /** 可选自定义内置浏览器悬浮控制条透明子窗口管理器（省略时自动内置独立单实例）。 */
  browserPillPortal?: OverlayPortalManager;

  /** 当前桌面实例运行态档位（`'production' | 'isolated'`），以只读启动参数注入 Preload 快照。 */
  runtimeProfile?: DesktopRuntimeProfile;

  /**
   * 预加载脚本（Preload Bundle）的绝对路径。
   *
   * @defaultValue `path.join(__dirname, '../preload/index.cjs')`
   */
  preloadPath?: string;

  /**
   * 生产环境渲染层入口 HTML 文件路径。
   *
   * @defaultValue `path.join(__dirname, '../renderer/index.html')`
   */
  rendererIndexPath?: string;

  /**
   * 开发模式下渲染层 Vite Dev Server 地址；为空或空白时自动回退至环境变量
   * `VERDOR_RENDERER_URL`，若仍为空则加载本地 `rendererIndexPath`。
   */
  devRendererUrl?: string;

  /**
   * 可选应用窗口图标路径（主要用于 Windows / Linux 窗口任务栏图标）；
   * 省略时自动解析 `resources/icons/icon.png`。
   */
  iconPath?: string;

  /**
   * 可选回调：当主工作台窗口关闭或执行整页重载时触发，用于通知深链控制器重置渲染层握手态。
   */
  onMainWindowDetached?: () => void;

  /**
   * 可选回调：当主工作台窗口前后台状态（聚焦/失焦/最小化/隐藏/恢复）变化时触发，
   * 用于联动 Computer Use 外部悬浮胶囊显隐（前台时由主窗口 DockedRim 承接，后台/最小化时才显示顶部浮窗）。
   */
  onMainWindowForegroundChanged?: (foreground: boolean) => void;

  /**
   * 可选回调：判定用户关闭主窗口（点击关闭按钮或 `Alt+F4`）时的处置策略：
   * - `'hide'`：隐藏窗口至系统托盘后台常驻（不退出进程）；
   * - `'minimize'`：无托盘环境降级为最小化至任务栏（防窗口失踪）；
   * - `'close'`：正常关闭窗口（如显式退出或 macOS）。
   */
  resolveCloseBehavior?: () => 'hide' | 'minimize' | 'close';
}

/**
 * `[Main]` 管理 Electron 主工作台窗口的生命周期与安全边界。
 *
 * @remarks
 * 安全与平台行为契约：
 * - **严格沙盒隔离**：全部受管窗口均通过 `createStrictWebPreferences` 强制锁定
 *   `contextIsolation: true`、`nodeIntegration: false` 与 `sandbox: true`，渲染进程仅允许通过
 *   Preload 白名单 `window.verdor` 与主进程通信；
 * - **macOS（`darwin`）标题栏适配**：`darwin` 下启用 `titleBarStyle: 'hiddenInset'` 并将红绿灯按钮
 *   定位在 `{ x: 14, y: 14 }`，使渲染层顶部导航栏能够与原生红绿灯共存并留出安全拖拽区；
 *   Windows / Linux 则使用 `'default'` 系统边框标题栏；
 * - **多屏可见性与防抖持久化**：恢复窗口位置前通过 `screen.getAllDisplays()` 校验是否仍处于
 *   任一活跃显示器工作区内（避免外接显示器断开后窗口隐身）；`resize` / `move` 以 250ms 防抖
 *   持久化，并在窗口 `close` 前清除定时器并立即落盘。
 */
export class WindowManager {
  private readonly store: DesktopStore;
  private readonly preloadPath: string;
  private readonly rendererIndexPath: string;
  private readonly devRendererUrl: string | null;
  private readonly windowIconPath: string | undefined;

  private readonly browserSurfaces?: BrowserSurfaceManager;
  private readonly overlayPortal: OverlayPortalManager;
  private readonly browserPillPortal: OverlayPortalManager;
  private readonly runtimeProfile: DesktopRuntimeProfile;
  private readonly onMainWindowDetached?: () => void;
  private readonly onMainWindowForegroundChanged?: (foreground: boolean) => void;
  private readonly resolveCloseBehavior?: () => 'hide' | 'minimize' | 'close';
  private forceClosing = false;
  private mainWindow: BrowserWindow | null = null;
  private saveBoundsTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * 构造主进程窗口管理器。
   *
   * @param options - 存储实例及可选脚本/渲染资源路径覆写项
   */
  constructor(options: WindowManagerOptions) {
    this.store = options.store;
    this.browserSurfaces = options.browserSurfaces;
    this.overlayPortal = options.overlayPortal ?? new OverlayPortalManager();
    this.browserPillPortal =
      options.browserPillPortal ??
      new OverlayPortalManager({
        windowName: BROWSER_PILL_PORTAL_WINDOW_NAME,
        hideOnBlur: false,
        disableOnLinux: true,
      });
    this.runtimeProfile = options.runtimeProfile ?? 'production';
    this.onMainWindowDetached = options.onMainWindowDetached;
    this.onMainWindowForegroundChanged = options.onMainWindowForegroundChanged;
    this.resolveCloseBehavior = options.resolveCloseBehavior;
    this.preloadPath = options.preloadPath ?? path.join(__dirname, '../preload/index.cjs');
    this.rendererIndexPath =
      options.rendererIndexPath ?? path.join(__dirname, '../renderer/index.html');
    const url = (options.devRendererUrl ?? process.env.VERDOR_RENDERER_URL ?? '').trim();
    this.devRendererUrl = url.length > 0 ? url : null;
    this.windowIconPath =
      options.iconPath ?? resolveAppResourceIconPath('icon.png') ?? undefined;
  }

  /**
   * 获取当前存活的主工作台窗口实例。
   *
   * @returns 主窗口存在且未销毁时返回该 {@link BrowserWindow}，否则返回 `null`
   */
  public getMainWindow(): BrowserWindow | null {
    return this.mainWindow && !this.mainWindow.isDestroyed() ? this.mainWindow : null;
  }

  /**
   * 获取主窗口关联的同进程透明子窗口 Overlay Portal 管理器。
   */
  public getOverlayPortalManager(): OverlayPortalManager {
    return this.overlayPortal;
  }

  /**
   * 获取主窗口关联的内嵌浏览器悬浮控制条专用透明子窗口管理器。
   */
  public getBrowserPillPortalManager(): OverlayPortalManager {
    return this.browserPillPortal;
  }

  /**
   * 判断主工作台窗口当前是否正处于桌面可见前台（未最小化、可见且持有焦点）。
   */
  public isMainWindowForeground(): boolean {
    const win = this.getMainWindow();
    if (!win) return false;
    const minimized = typeof win.isMinimized === 'function' ? win.isMinimized() : false;
    const visible = typeof win.isVisible === 'function' ? win.isVisible() : true;
    const focused = typeof win.isFocused === 'function' ? win.isFocused() : false;
    return !minimized && visible && focused;
  }

  private resolveInitialBackgroundColor(): string {
    try {
      const prefs =
        typeof this.store.loadPreferences === 'function' ? this.store.loadPreferences() : undefined;
      const storedPalette = prefs?.colorPalette;
      const palette = isColorPalette(storedPalette) ? storedPalette : DEFAULT_COLOR_PALETTE;
      const backgrounds = INITIAL_WINDOW_BACKGROUNDS[palette];
      const theme = prefs?.theme;
      if (theme === 'light') return backgrounds.light;
      if (theme === 'dark') return backgrounds.dark;
      if (typeof nativeTheme?.shouldUseDarkColors === 'boolean') {
        return nativeTheme.shouldUseDarkColors ? backgrounds.dark : backgrounds.light;
      }
    } catch {
      // 读取偏好失败时回落默认配色暗底色，不阻断建窗
    }
    return INITIAL_WINDOW_BACKGROUNDS[DEFAULT_COLOR_PALETTE].dark;
  }

  private createStrictWebPreferences(): NonNullable<BrowserWindowConstructorOptions['webPreferences']> {
    return {
      preload: this.preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      additionalArguments: [`--verdor-runtime-profile=${this.runtimeProfile}`],
      // 屏蔽 Chromium 内置英文拼写检查红波浪线，避免代码、命令与中英混排输入受干扰
      spellcheck: false,
      // 关闭后台节流，确保窗口失焦或处于后台时动画、流式文本与定时器仍持续流畅推进
      backgroundThrottling: false,
    };
  }

  private loadRouteIntoWindow(win: BrowserWindow, hashRoute?: string): void {
    const normalizedHash = hashRoute
      ? hashRoute.startsWith('#')
        ? hashRoute
        : `#${hashRoute}`
      : '';

    if (this.devRendererUrl) {
      const targetUrl = normalizedHash
        ? `${this.devRendererUrl.replace(/#.*$/, '')}${normalizedHash}`
        : this.devRendererUrl;
      void win.loadURL(targetUrl);
      return;
    }

    if (normalizedHash) {
      void win.loadFile(this.rendererIndexPath, {
        hash: normalizedHash.slice(1),
      });
    } else {
      void win.loadFile(this.rendererIndexPath);
    }
  }

  private schedulePersistBounds(win: BrowserWindow): void {
    if (this.saveBoundsTimer) {
      clearTimeout(this.saveBoundsTimer);
    }
    this.saveBoundsTimer = setTimeout(() => {
      this.saveBoundsTimer = null;
      this.persistBoundsNow(win);
    }, 250);
  }

  private persistBoundsNow(win: BrowserWindow): void {
    if (win.isDestroyed()) {
      return;
    }
    try {
      const isMaximized = win.isMaximized();
      const bounds = isMaximized ? win.getNormalBounds() : win.getBounds();
      this.store.saveWindowBounds({
        width: bounds.width,
        height: bounds.height,
        x: bounds.x,
        y: bounds.y,
        isMaximized,
      });
    } catch {
      // 忽略窗口几何状态持久化时的非致命磁盘错误
    }
  }

  /**
   * 创建或激活主工作台窗口。
   *
   * @remarks
   * 若主窗口已存在且未销毁，直接恢复最小化并显示聚焦；否则读取持久化窗口位置（校验在当前
   * 显示器可见后再应用坐标），按平台差异配置标题栏并挂载边界持久化监听。
   *
   * @returns 活跃的主工作台 {@link BrowserWindow} 实例
   */
  public createMainWindow(): BrowserWindow {
    const existing = this.getMainWindow();
    if (existing) {
      if (existing.isMinimized()) {
        existing.restore();
      }
      if (process.platform === 'darwin' && typeof app?.focus === 'function') {
        app.focus({ steal: true });
      }
      existing.show();
      existing.focus();
      return existing;
    }

    const saved = this.store.loadWindowBounds();
    const usePosition = saved && isBoundsVisibleOnAnyDisplay(saved);

    const isMac = process.platform === 'darwin';
    const isLinux = process.platform === 'linux';
    const initialBgColor = this.resolveInitialBackgroundColor();
    const win = new BrowserWindow({
      width: saved?.width ?? DEFAULT_MAIN_WIDTH,
      height: saved?.height ?? DEFAULT_MAIN_HEIGHT,
      x: usePosition ? saved.x : undefined,
      y: usePosition ? saved.y : undefined,
      minWidth: MIN_MAIN_WIDTH,
      minHeight: MIN_MAIN_HEIGHT,
      title: tMain('notifications:shell.appWindowTitle'),
      icon: this.windowIconPath,
      backgroundColor: initialBgColor,
      // 跨平台无系统原生大标题栏策略：
      // - macOS：`hiddenInset` 保留原生圆角与左上角红绿灯（中心与 52px 顶栏同为 y=26px）；
      // - Windows：`titleBarStyle: 'hidden'` 去掉系统标题栏横条，同时保留 Win11 原生圆角、阴影与边缘缩放；
      // - Linux：`frame: false` 在 X11 / Wayland 下彻底去除系统原生标题栏装饰条，由渲染层自绘右上角窗口控制三键。
      frame: !isLinux,
      titleBarStyle: isMac ? 'hiddenInset' : isLinux ? undefined : 'hidden',
      trafficLightPosition: isMac ? { x: 20, y: 19 } : undefined,
      autoHideMenuBar: !isMac,
      webPreferences: this.createStrictWebPreferences(),
    });

    if (!isMac && typeof win.setMenuBarVisibility === 'function') {
      win.setMenuBarVisibility(false);
    }

    if (saved?.isMaximized) {
      win.maximize();
    }

    // 禁止渲染层 target="_blank" / window.open 弹出裸 Electron 窗口；
    // 严格仅白名单放行同进程透明子窗口 Overlay Portal（bugs/0156），其余 HTTP(S) 外链转交系统默认浏览器。
    if (typeof win.webContents?.setWindowOpenHandler === 'function') {
      win.webContents.setWindowOpenHandler((details) => {
        const portalResponse =
          this.overlayPortal.handleWindowOpen(win, details) ??
          this.browserPillPortal.handleWindowOpen(win, details);
        if (portalResponse) {
          return portalResponse;
        }
        try {
          const parsed = new URL(details.url);
          if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            void shell.openExternal(parsed.href).catch((error: unknown) => {
              console.warn('Failed to open external browser URL', error);
            });
          }
        } catch {
          // 忽略非法 URL
        }
        return { action: 'deny' };
      });
    }

    if (typeof win.webContents?.on === 'function') {
      win.webContents.on('did-create-window', (childWindow, details) => {
        if (details.frameName === OVERLAY_PORTAL_WINDOW_NAME) {
          this.overlayPortal.attachPortalWindow(win, childWindow);
        } else if (details.frameName === BROWSER_PILL_PORTAL_WINDOW_NAME) {
          this.browserPillPortal.attachPortalWindow(win, childWindow);
        }
      });
    }

    this.loadRouteIntoWindow(win);

    const emitWindowVisibility = (
      visible: boolean,
      reason: WindowVisibilityEvent['reason'],
    ): void => {
      if (win.isDestroyed()) return;
      if (typeof win.webContents?.send !== 'function') return;
      const payload: WindowVisibilityEvent = { visible, reason };
      win.webContents.send(IPC_EVENTS.windowVisibility, payload);
    };

    const emitWindowFullscreen = (fullscreen: boolean): void => {
      if (win.isDestroyed()) return;
      if (typeof win.webContents?.send !== 'function') return;
      const payload: WindowFullscreenEvent = { fullscreen };
      win.webContents.send(IPC_EVENTS.windowFullscreen, payload);
    };

    const resolveWindowFullscreen = (): boolean => {
      if (win.isDestroyed()) return false;
      return typeof win.isFullScreen === 'function' ? win.isFullScreen() : false;
    };

    const emitWindowMaximized = (maximized: boolean): void => {
      if (win.isDestroyed()) return;
      if (typeof win.webContents?.send !== 'function') return;
      const payload: WindowMaximizedEvent = { maximized };
      win.webContents.send(IPC_EVENTS.windowMaximized, payload);
    };

    const resolveWindowMaximized = (): boolean => {
      if (win.isDestroyed()) return false;
      return typeof win.isMaximized === 'function' ? win.isMaximized() : false;
    };

    const resolveWindowVisible = (): boolean => {
      if (win.isDestroyed()) return false;
      const minimized = typeof win.isMinimized === 'function' ? win.isMinimized() : false;
      const visible = typeof win.isVisible === 'function' ? win.isVisible() : true;
      return !minimized && visible;
    };

    if (typeof win.webContents?.on === 'function') {
      win.webContents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
        if (isMainFrame && !isInPlace) {
          this.overlayPortal.dispose();
          this.browserPillPortal.dispose();
          this.onMainWindowDetached?.();
        }
      });
      win.webContents.on('did-finish-load', () => {
        emitWindowVisibility(resolveWindowVisible(), 'ready');
        emitWindowFullscreen(resolveWindowFullscreen());
        emitWindowMaximized(resolveWindowMaximized());
      });
      // BUG 0099: 监听渲染进程崩溃与无响应，落盘结构化诊断日志并提供带冷却保护的受控恢复。
      let lastCrashReloadMs = 0;
      win.webContents.on('render-process-gone', (_event, details) => {
        logMainError('window', 'Renderer process gone', {
          reason: details.reason,
          exitCode: details.exitCode,
        });
        this.overlayPortal.dispose();
        this.browserPillPortal.dispose();
        this.onMainWindowDetached?.();
        if (details.reason === 'clean-exit' || win.isDestroyed()) {
          return;
        }
        const now = Date.now();
        if (now - lastCrashReloadMs > 30_000) {
          lastCrashReloadMs = now;
          logMainWarn('window', 'Reloading main window after renderer crash', {
            reason: details.reason,
          });
          this.loadRouteIntoWindow(win);
        } else if (typeof dialog?.showMessageBox === 'function') {
          void dialog.showMessageBox(win, {
            type: 'error',
            title: tMain('notifications:shell.crashDialogTitle'),
            message: tMain('notifications:shell.crashDialogMessage'),
            detail: tMain('notifications:shell.crashDialogDetail', {
              reason: details.reason,
              exitCode: details.exitCode,
            }),
            buttons: [
              tMain('notifications:shell.crashDialogReload'),
              tMain('notifications:shell.crashDialogClose'),
            ],
          }).then((res) => {
            if (res.response === 0 && !win.isDestroyed()) {
              this.loadRouteIntoWindow(win);
            }
          });
        }
      });
    }

    win.on('unresponsive', () => {
      logMainWarn('window', 'Main window became unresponsive');
    });
    win.on('responsive', () => {
      logMainInfo('window', 'Main window recovered responsiveness');
    });

    const emitForegroundChanged = () => {
      this.onMainWindowForegroundChanged?.(this.isMainWindowForeground());
    };

    // 仅在窗口被明确最小化/隐藏/恢复/展示时通知渲染层，绝不将 blur 视作不可见（严格防回归 BUG 0025，BUG 0087 主线 D）。
    win.on('minimize', () => {
      emitWindowVisibility(false, 'minimize');
      emitForegroundChanged();
    });
    win.on('hide', () => {
      emitWindowVisibility(false, 'hide');
      emitForegroundChanged();
    });
    win.on('restore', () => {
      emitWindowVisibility(resolveWindowVisible(), 'restore');
      emitForegroundChanged();
    });
    win.on('show', () => {
      emitWindowVisibility(resolveWindowVisible(), 'show');
      emitForegroundChanged();
    });
    win.on('enter-full-screen', () => {
      emitWindowFullscreen(true);
      emitWindowMaximized(false);
    });
    win.on('leave-full-screen', () => {
      emitWindowFullscreen(false);
      emitWindowMaximized(resolveWindowMaximized());
    });
    win.on('maximize', () => {
      emitWindowMaximized(true);
    });
    win.on('unmaximize', () => {
      emitWindowMaximized(false);
    });
    win.on('focus', () => emitForegroundChanged());
    win.on('blur', () => emitForegroundChanged());

    win.on('resize', () => this.schedulePersistBounds(win));
    win.on('move', () => this.schedulePersistBounds(win));
    win.on('close', (event) => {
      if (this.saveBoundsTimer) {
        clearTimeout(this.saveBoundsTimer);
        this.saveBoundsTimer = null;
      }
      this.persistBoundsNow(win);

      if (this.forceClosing) {
        return;
      }
      const behavior = this.resolveCloseBehavior?.() ?? 'close';
      if (behavior === 'hide') {
        event.preventDefault();
        emitWindowVisibility(false, 'hide');
        if (typeof win.hide === 'function') {
          win.hide();
        }
        emitForegroundChanged();
        return;
      }
      if (behavior === 'minimize') {
        event.preventDefault();
        if (typeof win.minimize === 'function') {
          win.minimize();
        }
      }
    });
    win.on('closed', () => {
      if (this.mainWindow === win) {
        this.disposeBrowserSurfaces();
        this.mainWindow = null;
        this.onMainWindowForegroundChanged?.(false);
        this.onMainWindowDetached?.();
      }
    });

    this.mainWindow = win;
    return win;
  }

  /**
   * 聚焦既有主工作台窗口，若尚未创建或已销毁则重新创建。
   *
   * @returns 聚焦后的主工作台 {@link BrowserWindow} 实例
   */
  public focusOrCreateMainWindow(): BrowserWindow {
    return this.createMainWindow();
  }

  /** 语言切换后按当前主进程语言刷新主窗口原生标题。 */
  public refreshLocale(): void {
    const win = this.getMainWindow();
    if (win && typeof win.setTitle === 'function') {
      win.setTitle(tMain('notifications:shell.appWindowTitle'));
    }
  }

  /** 释放主窗口的原生浏览器视图与透明子窗口 Portal，重复调用安全。 */
  public disposeBrowserSurfaces(): void {
    this.overlayPortal.dispose();
    this.browserPillPortal.dispose();
    this.browserSurfaces?.disposeAll();
  }

  /**
   * 清除待落盘的几何防抖定时器，并关闭主工作台窗口。
   */
  public closeAllWindows(): void {
    this.disposeBrowserSurfaces();
    if (this.saveBoundsTimer) {
      clearTimeout(this.saveBoundsTimer);
      this.saveBoundsTimer = null;
    }
    const main = this.getMainWindow();
    if (main) {
      this.forceClosing = true;
      try {
        main.close();
      } finally {
        this.forceClosing = false;
      }
      this.mainWindow = null;
    }
  }
}

// ==============================
// 私有默认尺寸常量与显示器可见性辅助
// ==============================

const DEFAULT_MAIN_WIDTH = 1440;
const DEFAULT_MAIN_HEIGHT = 920;
const MIN_MAIN_WIDTH = 1024;
const MIN_MAIN_HEIGHT = 680;

/**
 * 各配色方案在浅色 / 深色下的窗口初始底色，须与渲染层 `--background` 语义 Token 保持一致，
 * 避免首帧绘制前出现异色闪烁。
 */
const INITIAL_WINDOW_BACKGROUNDS: Readonly<Record<ColorPalette, { light: string; dark: string }>> = {
  moon: { light: '#f6f5f1', dark: '#121419' },
  qinqi: { light: '#f7f6f3', dark: '#141413' },
};

function isBoundsVisibleOnAnyDisplay(bounds: WindowBoundsState): boolean {
  if (bounds.x === undefined || bounds.y === undefined) {
    return false;
  }
  const displays = screen.getAllDisplays();
  return displays.some((display) => {
    const area = display.workArea;
    return (
      bounds.x! >= area.x - bounds.width + 64 &&
      bounds.x! <= area.x + area.width - 64 &&
      bounds.y! >= area.y &&
      bounds.y! <= area.y + area.height - 64
    );
  });
}
