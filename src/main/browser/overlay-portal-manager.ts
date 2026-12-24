/**
 * `[Main]` 同进程透明子窗口 Overlay Portal（`verdor-overlay-portal`）白名单与几何托管器（`bugs/0156`）。
 *
 * @remarks
 * 当 HoverCard 几何矩形不可避免地与右侧原生 `WebContentsView` 重叠时，渲染层通过
 * `window.open('', 'verdor-overlay-portal')` 拉起与主窗口共享同一 OS 渲染进程的透明子窗口，
 * 直接使用 `ReactDOM.createPortal` 渲染卡片并浮于原生浏览器之上，全程无需隐藏或截取浏览器静态图。
 *
 * 安全与生命周期边界：
 * - 严格仅放行精确 `frameName === 'verdor-overlay-portal'` 且 URL 为空或 `about:blank` 的请求；
 * - 强制锁死 `sandbox: true`、`contextIsolation: true`、`nodeIntegration: false`、`focusable: false`；
 * - 为子窗口打标 `__verdorAuxiliary = true`，不干扰 IPC 广播与 `window-all-closed` 退出守卫；
 * - 阻止子窗口自身顶层导航，子窗口外链同样仅允许 `http:` / `https:` 交由系统默认浏览器打开；
 * - 监听父窗口 `move`/`resize`/`blur`/`minimize`/`hide`/`closed` 与全屏切换，自动跟随或隐藏。
 */

import {
  shell,
  type BrowserWindow,
  type Rectangle,
  type WindowOpenHandlerResponse,
} from 'electron';
import {
  OVERLAY_PORTAL_SHADOW_MARGIN_PX,
  OVERLAY_PORTAL_WINDOW_NAME,
  type OverlayPortalBounds,
  type OverlayPortalSyncResult,
} from '../../shared/types/browser';

// ==============================
// 导出白名单判定、坐标换算与管理器
// ==============================

/** [Main] {@link OverlayPortalManager} 可替换宿主依赖与窗口行为配置（便于复用与无头单元测试）。 */
export interface OverlayPortalManagerHost {
  readonly openExternal?: (url: string) => Promise<void>;
  /** 放行的同进程透明子窗口名称，默认 {@link OVERLAY_PORTAL_WINDOW_NAME}。 */
  readonly windowName?: string;
  /** 父窗口失焦（`blur`）时是否自动隐藏子窗口，默认 `true`（悬浮卡片开启，常驻控制条设为 `false`）。 */
  readonly hideOnBlur?: boolean;
  /** 是否在 Linux 下禁用独立透明子窗口（防 Wayland/X11 游离错位，见 `bugs/0170`），默认 `false`。 */
  readonly disableOnLinux?: boolean;
  /** 可选平台覆写（默认 `process.platform`，便于跨平台单元测试）。 */
  readonly platform?: NodeJS.Platform;
}

/**
 * 校验主窗口 `window.open` 请求是否命中同进程透明子窗口 Portal 白名单。
 *
 * @remarks
 * 仅接受精确匹配 `expectedWindowName`（默认 `'verdor-overlay-portal'`）且目标地址为空字符串或 `about:blank`。
 */
export function isOverlayPortalWindowOpen(
  details: {
    readonly url?: string;
    readonly frameName?: string;
  },
  expectedWindowName = OVERLAY_PORTAL_WINDOW_NAME,
): boolean {
  if (details.frameName !== expectedWindowName) {
    return false;
  }
  const normalizedUrl = typeof details.url === 'string' ? details.url.trim() : '';
  return normalizedUrl === '' || normalizedUrl === 'about:blank';
}

/**
 * 将相对主窗口客户区的浮层内容矩形换算为含四周阴影安全边距的屏幕绝对 DIP 窗口矩形。
 */
export function computeOverlayPortalScreenRect(
  parentContentBounds: Rectangle,
  bounds: OverlayPortalBounds,
): {
  readonly rect: Rectangle;
  readonly paddingPx: number;
  readonly contentScreenX: number;
  readonly contentScreenY: number;
} | null {
  if (
    !Number.isFinite(bounds.x) ||
    !Number.isFinite(bounds.y) ||
    !Number.isFinite(bounds.width) ||
    !Number.isFinite(bounds.height) ||
    bounds.width <= 0 ||
    bounds.height <= 0
  ) {
    return null;
  }
  const paddingPx = normalizeShadowPadding(bounds.paddingPx);
  const contentWidth = Math.max(1, Math.round(bounds.width));
  const contentHeight = Math.max(1, Math.round(bounds.height));
  const contentScreenX = Math.round(parentContentBounds.x + bounds.x);
  const contentScreenY = Math.round(parentContentBounds.y + bounds.y);
  return {
    rect: {
      x: contentScreenX - paddingPx,
      y: contentScreenY - paddingPx,
      width: contentWidth + paddingPx * 2,
      height: contentHeight + paddingPx * 2,
    },
    paddingPx,
    contentScreenX,
    contentScreenY,
  };
}

/**
 * `[Main]` 管理主窗口预热复用的单实例同进程透明子窗口 Portal。
 */
export class OverlayPortalManager {
  private parent: BrowserWindow | null = null;
  private portalWindow: BrowserWindow | null = null;
  private detachParentListeners: (() => void) | null = null;
  private lastClientBounds: OverlayPortalBounds | null = null;
  private desiredVisible = false;
  private suspendedByParent = false;
  private readonly openExternal: (url: string) => Promise<void>;
  private readonly windowName: string;
  private readonly hideOnBlur: boolean;
  private readonly disableOnLinux: boolean;
  private readonly platform: NodeJS.Platform;

  public constructor(host?: OverlayPortalManagerHost) {
    this.openExternal = host?.openExternal ?? ((url) => shell.openExternal(url));
    this.windowName = host?.windowName ?? OVERLAY_PORTAL_WINDOW_NAME;
    this.hideOnBlur = host?.hideOnBlur ?? true;
    this.disableOnLinux = host?.disableOnLinux ?? false;
    this.platform = host?.platform ?? process.platform;
  }

  /**
   * 拦截并放行符合白名单的同进程透明子窗口请求；非白名单请求返回 `null` 交回调用方处理。
   */
  public handleWindowOpen(
    parent: BrowserWindow,
    details: { readonly url?: string; readonly frameName?: string },
  ): WindowOpenHandlerResponse | null {
    if (!isOverlayPortalWindowOpen(details, this.windowName)) {
      return null;
    }
    if ((this.disableOnLinux && this.platform === 'linux') || parent.isDestroyed()) {
      return { action: 'deny' };
    }
    const contentBounds =
      typeof parent.getContentBounds === 'function'
        ? parent.getContentBounds()
        : { x: 0, y: 0, width: 1, height: 1 };

    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        parent,
        transparent: true,
        frame: false,
        hasShadow: false,
        focusable: false,
        skipTaskbar: true,
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        closable: false,
        roundedCorners: false,
        // Windows 无边框窗口在非 100% DPI 下启用 useContentSize 易产生 1~2px 偏移，关闭后 setBounds 直接精确对齐外框。
        useContentSize: this.platform !== 'win32',
        minWidth: 1,
        minHeight: 1,
        show: false,
        backgroundColor: '#00000000',
        x: Math.round(contentBounds.x),
        y: Math.round(contentBounds.y),
        width: 1,
        height: 1,
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          backgroundThrottling: false,
        },
      },
    };
  }

  /**
   * 绑定由主窗口 `did-create-window` 产出的同进程透明子窗口，打标辅助窗口并挂载安全与父窗跟随监听。
   */
  public attachPortalWindow(parent: BrowserWindow, childWindow: BrowserWindow): void {
    if (this.portalWindow && this.portalWindow !== childWindow) {
      this.destroyPortalWindowOnly();
    }
    if (this.parent !== parent) {
      this.detachParentListeners?.();
      this.detachParentListeners = null;
      this.parent = parent;
      this.bindParentWindow(parent);
    }

    markAuxiliaryPortalWindow(childWindow);
    this.portalWindow = childWindow;
    this.lockChildWindowSecurity(childWindow);

    if (typeof childWindow.on === 'function') {
      childWindow.on('closed', () => {
        if (this.portalWindow === childWindow) {
          this.portalWindow = null;
          this.desiredVisible = false;
        }
      });
    }

    if (this.desiredVisible && this.lastClientBounds) {
      this.syncBounds(this.lastClientBounds);
    }
  }

  /** 查询当前是否已存在存活的透明子窗口实例。 */
  public hasPortalWindow(): boolean {
    return Boolean(this.portalWindow && !this.portalWindow.isDestroyed());
  }

  /**
   * 同步透明子窗口相对主窗口客户区的边界并以非激活态展示，返回经 OS 边界校准后的实际内容偏移。
   */
  public syncBounds(bounds: OverlayPortalBounds): OverlayPortalSyncResult {
    const paddingPx = normalizeShadowPadding(bounds.paddingPx);
    if (this.disableOnLinux && this.platform === 'linux') {
      this.hide();
      return { visible: false, offsetX: paddingPx, offsetY: paddingPx };
    }
    const parent = this.parent;
    const portal = this.portalWindow;
    if (
      !parent ||
      parent.isDestroyed() ||
      !portal ||
      portal.isDestroyed() ||
      typeof parent.getContentBounds !== 'function'
    ) {
      this.hide();
      return { visible: false, offsetX: paddingPx, offsetY: paddingPx };
    }

    if (!isParentWindowVisible(parent)) {
      if (!this.hideOnBlur) {
        this.lastClientBounds = bounds;
        this.desiredVisible = true;
        this.suspendForParent();
      } else {
        this.hide();
      }
      return { visible: false, offsetX: paddingPx, offsetY: paddingPx };
    }

    const computed = computeOverlayPortalScreenRect(parent.getContentBounds(), bounds);
    if (!computed) {
      this.hide();
      return { visible: false, offsetX: paddingPx, offsetY: paddingPx };
    }

    this.lastClientBounds = bounds;
    this.desiredVisible = true;
    this.suspendedByParent = false;

    if (
      typeof portal.getParentWindow === 'function' &&
      typeof portal.setParentWindow === 'function' &&
      portal.getParentWindow() !== parent
    ) {
      portal.setParentWindow(parent);
    }

    portal.setBounds(computed.rect, false);
    if (this.platform === 'win32' && typeof portal.getBounds === 'function') {
      const applied = portal.getBounds();
      if (applied.width !== computed.rect.width || applied.height !== computed.rect.height) {
        if (typeof portal.setMinimumSize === 'function') {
          portal.setMinimumSize(1, 1);
        }
        portal.setBounds(computed.rect, false);
      }
    }
    if (typeof portal.isVisible !== 'function' || !portal.isVisible()) {
      portal.showInactive();
    }

    const actual = typeof portal.getBounds === 'function' ? portal.getBounds() : computed.rect;
    return {
      visible: true,
      offsetX: Math.max(0, computed.contentScreenX - actual.x),
      offsetY: Math.max(0, computed.contentScreenY - actual.y),
    };
  }

  /** 隐藏透明子窗口但不销毁实例，保留预热状态供下次复用。 */
  public hide(): void {
    this.desiredVisible = false;
    this.suspendedByParent = false;
    const portal = this.portalWindow;
    if (portal && !portal.isDestroyed()) {
      if (typeof portal.isVisible !== 'function' || portal.isVisible()) {
        portal.hide();
      }
    }
  }

  /** 彻底销毁透明子窗口并注销父窗口监听（供主窗口关闭、整页重载或应用退出时调用）。 */
  public dispose(): void {
    this.desiredVisible = false;
    this.suspendedByParent = false;
    this.lastClientBounds = null;
    this.detachParentListeners?.();
    this.detachParentListeners = null;
    this.parent = null;
    this.destroyPortalWindowOnly();
  }

  // ==============================
  // 私有安全锁死与父窗口生命周期跟随
  // ==============================

  private suspendForParent(): void {
    this.suspendedByParent = true;
    const portal = this.portalWindow;
    if (portal && !portal.isDestroyed()) {
      if (typeof portal.isVisible !== 'function' || portal.isVisible()) {
        portal.hide();
      }
    }
  }

  private destroyPortalWindowOnly(): void {
    const portal = this.portalWindow;
    this.portalWindow = null;
    if (portal && !portal.isDestroyed()) {
      try {
        portal.destroy();
      } catch {
        // 忽略主窗口关闭竞态下的子窗口销毁异常
      }
    }
  }

  private lockChildWindowSecurity(childWindow: BrowserWindow): void {
    const contents = childWindow.webContents;
    if (!contents || (typeof contents.isDestroyed === 'function' && contents.isDestroyed())) {
      return;
    }
    if (typeof contents.on === 'function') {
      contents.on('will-navigate', (event) => {
        event.preventDefault();
      });
    }
    if (typeof contents.setWindowOpenHandler === 'function') {
      contents.setWindowOpenHandler(({ url }) => {
        try {
          const parsed = new URL(url);
          if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            void this.openExternal(parsed.href).catch(() => {});
          }
        } catch {
          // 忽略非法 URL
        }
        return { action: 'deny' };
      });
    }
  }

  private bindParentWindow(parent: BrowserWindow): void {
    if (typeof parent.on !== 'function' || typeof parent.removeListener !== 'function') {
      return;
    }

    const syncIfVisible = () => {
      if (!this.desiredVisible || !this.lastClientBounds) return;
      this.syncBounds(this.lastClientBounds);
    };
    const restoreIfSuspended = () => {
      if (!this.desiredVisible || !this.lastClientBounds) return;
      if (this.suspendedByParent || !this.hideOnBlur) {
        this.syncBounds(this.lastClientBounds);
      }
    };
    const handleParentHidden = () => {
      if (!this.hideOnBlur) {
        // 常驻控制条（如浏览器悬浮条）在父窗最小化或隐藏至 Windows 托盘时仅暂隐，恢复主窗后自动重现。
        this.suspendForParent();
      } else {
        this.hide();
      }
    };
    const hidePortal = () => {
      this.hide();
    };
    const handleClosed = () => {
      this.dispose();
    };

    parent.on('move', syncIfVisible);
    parent.on('moved', syncIfVisible);
    parent.on('resize', syncIfVisible);
    parent.on('resized', syncIfVisible);
    parent.on('maximize', syncIfVisible);
    parent.on('unmaximize', syncIfVisible);
    parent.on('enter-full-screen', syncIfVisible);
    parent.on('leave-full-screen', syncIfVisible);
    parent.on('restore', restoreIfSuspended);
    parent.on('show', restoreIfSuspended);
    if (this.hideOnBlur) {
      parent.on('blur', hidePortal);
    }
    parent.on('minimize', handleParentHidden);
    parent.on('hide', handleParentHidden);
    parent.on('closed', handleClosed);

    this.detachParentListeners = () => {
      if (!parent.isDestroyed()) {
        parent.removeListener('move', syncIfVisible);
        parent.removeListener('moved', syncIfVisible);
        parent.removeListener('resize', syncIfVisible);
        parent.removeListener('resized', syncIfVisible);
        parent.removeListener('maximize', syncIfVisible);
        parent.removeListener('unmaximize', syncIfVisible);
        parent.removeListener('enter-full-screen', syncIfVisible);
        parent.removeListener('leave-full-screen', syncIfVisible);
        parent.removeListener('restore', restoreIfSuspended);
        parent.removeListener('show', restoreIfSuspended);
        if (this.hideOnBlur) {
          parent.removeListener('blur', hidePortal);
        }
        parent.removeListener('minimize', handleParentHidden);
        parent.removeListener('hide', handleParentHidden);
        parent.removeListener('closed', handleClosed);
      }
    };
  }
}

// ==============================
// 私有辅助函数
// ==============================

function normalizeShadowPadding(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return OVERLAY_PORTAL_SHADOW_MARGIN_PX;
  }
  return Math.max(0, Math.min(64, Math.round(value)));
}

function isParentWindowVisible(parent: BrowserWindow): boolean {
  const visible = typeof parent.isVisible === 'function' ? parent.isVisible() : true;
  const minimized = typeof parent.isMinimized === 'function' ? parent.isMinimized() : false;
  return visible && !minimized;
}

function markAuxiliaryPortalWindow(win: BrowserWindow): void {
  try {
    (win as unknown as { __verdorAuxiliary?: boolean }).__verdorAuxiliary = true;
  } catch {
    // 忽略只读模拟对象
  }
}
