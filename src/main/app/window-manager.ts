import { BrowserWindow, screen, shell, type BrowserWindowConstructorOptions } from 'electron';
import path from 'node:path';
import type { BrowserSurfaceManager } from '../browser';
import type { DesktopStore, WindowBoundsState } from '../storage/desktop-store';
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
}

/**
 * `[Main]` 预留的桌面桌宠浮层窗口（`#/overlay/pet`）创建选项。
 */
export interface PetOverlayOptions {
  /**
   * 浮层窗口初始宽度（像素）。
   *
   * @defaultValue 220
   */
  width?: number;

  /**
   * 浮层窗口初始高度（像素）。
   *
   * @defaultValue 220
   */
  height?: number;

  /**
   * 浮层窗口是否始终置顶显示。
   *
   * @defaultValue true
   */
  alwaysOnTop?: boolean;
}

/**
 * `[Main]` 管理 Electron 主工作台窗口与预留桌宠透明浮层窗口的生命周期与安全边界。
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
  private mainWindow: BrowserWindow | null = null;
  private petOverlayWindow: BrowserWindow | null = null;
  private saveBoundsTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * 构造主进程窗口管理器。
   *
   * @param options - 存储实例及可选脚本/渲染资源路径覆写项
   */
  constructor(options: WindowManagerOptions) {
    this.store = options.store;
    this.browserSurfaces = options.browserSurfaces;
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
   * 获取当前存活的桌宠透明浮层窗口实例。
   *
   * @returns 浮层窗口存在且未销毁时返回该 {@link BrowserWindow}，否则返回 `null`
   */
  public getPetOverlayWindow(): BrowserWindow | null {
    return this.petOverlayWindow && !this.petOverlayWindow.isDestroyed()
      ? this.petOverlayWindow
      : null;
  }

  private createStrictWebPreferences(): NonNullable<BrowserWindowConstructorOptions['webPreferences']> {
    return {
      preload: this.preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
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
      existing.show();
      existing.focus();
      return existing;
    }

    const saved = this.store.loadWindowBounds();
    const usePosition = saved && isBoundsVisibleOnAnyDisplay(saved);

    const win = new BrowserWindow({
      width: saved?.width ?? DEFAULT_MAIN_WIDTH,
      height: saved?.height ?? DEFAULT_MAIN_HEIGHT,
      x: usePosition ? saved.x : undefined,
      y: usePosition ? saved.y : undefined,
      minWidth: MIN_MAIN_WIDTH,
      minHeight: MIN_MAIN_HEIGHT,
      title: '幽篁 · Verdor',
      icon: this.windowIconPath,
      backgroundColor: '#141518',
      // macOS 使用 hiddenInset 保留顶部拖拽栏并为左上角红绿灯留白（中心与顶栏内容同为 y≈31px）；Windows/Linux 使用标准标题栏
      titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
      trafficLightPosition: process.platform === 'darwin' ? { x: 20, y: 24 } : undefined,
      webPreferences: this.createStrictWebPreferences(),
    });

    if (saved?.isMaximized) {
      win.maximize();
    }

    // 禁止渲染层 target="_blank" / window.open 弹出裸 Electron 窗口；仅白名单 HTTP(S) 转交系统默认浏览器。
    if (typeof win.webContents?.setWindowOpenHandler === 'function') {
      win.webContents.setWindowOpenHandler(({ url }) => {
        try {
          const parsed = new URL(url);
          if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            void shell.openExternal(parsed.href).catch((error: unknown) => {
              console.warn('打开系统外部浏览器失败', error);
            });
          }
        } catch {
          // 忽略非法 URL
        }
        return { action: 'deny' };
      });
    }

    this.loadRouteIntoWindow(win);

    win.on('resize', () => this.schedulePersistBounds(win));
    win.on('move', () => this.schedulePersistBounds(win));
    win.on('close', () => {
      if (this.saveBoundsTimer) {
        clearTimeout(this.saveBoundsTimer);
        this.saveBoundsTimer = null;
      }
      this.persistBoundsNow(win);
    });
    win.on('closed', () => {
      if (this.mainWindow === win) {
        this.disposeBrowserSurfaces();
        this.mainWindow = null;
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

  /**
   * 打开预留的可选透明桌宠浮层窗口（加载共享 Hash 路由 `#/overlay/pet`）。
   *
   * @remarks
   * 若浮层窗口已存活，直接显示并返回既有实例；新建窗口固定采用无边框透明置顶样式，
   * 同样受严格沙盒 `webPreferences` 约束。
   *
   * @param options - 浮层尺寸与置顶行为可选配置
   * @returns 浮层 {@link BrowserWindow} 实例
   */
  public openPetOverlayWindow(options: PetOverlayOptions = {}): BrowserWindow {
    const existing = this.getPetOverlayWindow();
    if (existing) {
      existing.show();
      return existing;
    }

    const overlay = new BrowserWindow({
      width: options.width ?? DEFAULT_PET_WIDTH,
      height: options.height ?? DEFAULT_PET_HEIGHT,
      frame: false,
      transparent: true,
      resizable: false,
      hasShadow: false,
      skipTaskbar: true,
      alwaysOnTop: options.alwaysOnTop ?? true,
      webPreferences: this.createStrictWebPreferences(),
    });

    this.loadRouteIntoWindow(overlay, '#/overlay/pet');

    overlay.on('closed', () => {
      if (this.petOverlayWindow === overlay) {
        this.petOverlayWindow = null;
      }
    });

    this.petOverlayWindow = overlay;
    return overlay;
  }

  /**
   * 幂等关闭桌宠浮层窗口并清空内部引用。
   */
  public closePetOverlayWindow(): void {
    const overlay = this.getPetOverlayWindow();
    if (overlay) {
      overlay.close();
      this.petOverlayWindow = null;
    }
  }

  /** 释放主窗口的原生浏览器视图，重复调用安全。 */
  public disposeBrowserSurfaces(): void {
    this.browserSurfaces?.disposeAll();
  }

  /**
   * 清除待落盘的几何防抖定时器，并依次关闭桌宠浮层窗口与主工作台窗口。
   */
  public closeAllWindows(): void {
    this.disposeBrowserSurfaces();
    if (this.saveBoundsTimer) {
      clearTimeout(this.saveBoundsTimer);
      this.saveBoundsTimer = null;
    }
    this.closePetOverlayWindow();
    const main = this.getMainWindow();
    if (main) {
      main.close();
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
const DEFAULT_PET_WIDTH = 220;
const DEFAULT_PET_HEIGHT = 220;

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
