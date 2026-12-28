/**
 * `[Main]` `overlay` 附属独立无头次级弹出卡窗口管理器（`popoverWin`，`design/0057`、`design/0091 §4.3`）。
 *
 * @remarks
 * 采用独立次级无边框透明 `BrowserWindow`（`markAuxiliaryWindow(win, 'plugin-popover')`）承载悬浮挂件的
 * 点击气泡，彻底避免扩缩主 `overlay` 窗口尺寸导致的原点跳动；按屏幕象限自动翻转锚定，失焦或锁屏时自动隐藏。
 *
 * @packageDocumentation
 */

import { BrowserWindow, type BrowserWindowConstructorOptions } from 'electron';
import { IPC_PLUGIN_WINDOW } from '../../shared/contracts/channels';
import type {
  PluginWindowPopoverBootstrapPayload,
  PluginWindowPopoverDto,
} from '../../shared/types/plugin';
import { markAuxiliaryWindow } from '../app/auxiliary-window';
import type { WindowRect } from './placement-store';

// ==============================
// 导出象限翻转纯算法与弹出卡管理器
// ==============================

/** 弹出卡相对锚定浮窗的首选方位。 */
export type PopoverPreferredPlacement = 'auto' | 'top' | 'bottom' | 'left' | 'right';

/** 弹出卡与主悬浮窗之间的默认间距（CSS px）。 */
export const DEFAULT_POPOVER_GAP_PX = 10;

/** 弹出卡最小逻辑宽度（CSS px，`design/0091 §4.3`）。 */
export const POPOVER_MIN_WIDTH_PX = 160;
/** 弹出卡最大逻辑宽度（CSS px，`design/0091 §4.3`）。 */
export const POPOVER_MAX_WIDTH_PX = 320;
/** 弹出卡默认逻辑宽度（CSS px，`design/0091 §4.3`）。 */
export const POPOVER_DEFAULT_WIDTH_PX = 280;
/** 弹出卡最小逻辑高度（CSS px，`design/0091 §4.3`）。 */
export const POPOVER_MIN_HEIGHT_PX = 80;
/** 弹出卡最大逻辑高度（CSS px，`design/0091 §4.3`）。 */
export const POPOVER_MAX_HEIGHT_PX = 240;
/** 弹出卡默认逻辑高度（CSS px，`design/0091 §4.3`）。 */
export const POPOVER_DEFAULT_HEIGHT_PX = 160;

/**
 * 按屏幕象限自适应翻转并钳位独立无头弹出卡边界（零主浮窗原点跳动）。
 *
 * @param anchorBounds - 主 `overlay` 悬浮窗当前屏幕矩形
 * @param workArea - 所属显示器工作区矩形
 * @param popoverConfig - 蓝图声明的弹出卡宽高上限
 * @param preferredPlacement - 优先弹出方向（默认 `'auto'`）
 * @returns 弹出卡最终屏幕矩形与实际落位方向
 */
export function computePopoverBounds(
  anchorBounds: WindowRect,
  workArea: WindowRect,
  popoverConfig?: PluginWindowPopoverDto | null,
  preferredPlacement: PopoverPreferredPlacement = 'auto',
): { readonly bounds: WindowRect; readonly placement: 'top' | 'bottom' | 'left' | 'right' } {
  const width = clampInt(
    popoverConfig?.maxWidth || POPOVER_DEFAULT_WIDTH_PX,
    POPOVER_MIN_WIDTH_PX,
    Math.min(POPOVER_MAX_WIDTH_PX, Math.max(POPOVER_MIN_WIDTH_PX, workArea.width - 16)),
  );
  const height = clampInt(
    popoverConfig?.maxHeight || POPOVER_DEFAULT_HEIGHT_PX,
    POPOVER_MIN_HEIGHT_PX,
    Math.min(POPOVER_MAX_HEIGHT_PX, Math.max(POPOVER_MIN_HEIGHT_PX, workArea.height - 16)),
  );

  const spaceTop = anchorBounds.y - workArea.y;
  const spaceBottom = workArea.y + workArea.height - (anchorBounds.y + anchorBounds.height);
  const spaceLeft = anchorBounds.x - workArea.x;
  const spaceRight = workArea.x + workArea.width - (anchorBounds.x + anchorBounds.width);

  const fits = (dir: 'top' | 'bottom' | 'left' | 'right'): boolean => {
    switch (dir) {
      case 'top':
        return spaceTop >= height + DEFAULT_POPOVER_GAP_PX;
      case 'bottom':
        return spaceBottom >= height + DEFAULT_POPOVER_GAP_PX;
      case 'left':
        return spaceLeft >= width + DEFAULT_POPOVER_GAP_PX;
      case 'right':
        return spaceRight >= width + DEFAULT_POPOVER_GAP_PX;
    }
  };

  let placement: 'top' | 'bottom' | 'left' | 'right';
  if (preferredPlacement !== 'auto' && fits(preferredPlacement)) {
    placement = preferredPlacement;
  } else if (preferredPlacement === 'top') {
    placement = fits('bottom') ? 'bottom' : spaceTop >= spaceBottom ? 'top' : 'bottom';
  } else if (preferredPlacement === 'bottom') {
    placement = fits('top') ? 'top' : spaceBottom >= spaceTop ? 'bottom' : 'top';
  } else if (preferredPlacement === 'left') {
    placement = fits('right') ? 'right' : spaceLeft >= spaceRight ? 'left' : 'right';
  } else if (preferredPlacement === 'right') {
    placement = fits('left') ? 'left' : spaceRight >= spaceLeft ? 'right' : 'left';
  } else {
    // auto：默认优先上方 -> 下方 -> 左侧 -> 右侧，按空间充裕度自动翻转
    if (fits('top')) {
      placement = 'top';
    } else if (fits('bottom')) {
      placement = 'bottom';
    } else if (fits('left')) {
      placement = 'left';
    } else if (fits('right')) {
      placement = 'right';
    } else {
      const candidates: ReadonlyArray<readonly ['top' | 'bottom' | 'left' | 'right', number]> = [
        ['top', spaceTop],
        ['bottom', spaceBottom],
        ['left', spaceLeft],
        ['right', spaceRight],
      ];
      placement = candidates.reduce((a, b) => (b[1] > a[1] ? b : a))[0];
    }
  }

  let x = anchorBounds.x;
  let y = anchorBounds.y;
  if (placement === 'top') {
    x = anchorBounds.x + Math.round((anchorBounds.width - width) / 2);
    y = anchorBounds.y - height - DEFAULT_POPOVER_GAP_PX;
  } else if (placement === 'bottom') {
    x = anchorBounds.x + Math.round((anchorBounds.width - width) / 2);
    y = anchorBounds.y + anchorBounds.height + DEFAULT_POPOVER_GAP_PX;
  } else if (placement === 'left') {
    x = anchorBounds.x - width - DEFAULT_POPOVER_GAP_PX;
    y = anchorBounds.y + Math.round((anchorBounds.height - height) / 2);
  } else {
    x = anchorBounds.x + anchorBounds.width + DEFAULT_POPOVER_GAP_PX;
    y = anchorBounds.y + Math.round((anchorBounds.height - height) / 2);
  }

  const clampedX = clampInt(x, workArea.x + 8, Math.max(workArea.x + 8, workArea.x + workArea.width - width - 8));
  const clampedY = clampInt(y, workArea.y + 8, Math.max(workArea.y + 8, workArea.y + workArea.height - height - 8));

  return {
    bounds: { x: clampedX, y: clampedY, width, height },
    placement,
  };
}

/** 独立无头弹出卡管理器构造选项。 */
export interface PluginPopoverWindowControllerOptions {
  readonly preloadPath: string;
  readonly loadWindowPage: (win: BrowserWindow, query: Record<string, string>) => void;
  readonly createBrowserWindow?: (opts: BrowserWindowConstructorOptions) => BrowserWindow;
}

/**
 * `[Main]` 管理单实例（或按所属浮窗键复用的）独立无头弹出卡 `popoverWin`。
 */
export class PluginPopoverWindowController {
  private readonly options: PluginPopoverWindowControllerOptions;
  private win: BrowserWindow | null = null;
  private ownerKey: string | null = null;
  private ready = false;
  private latestPayload: PluginWindowPopoverBootstrapPayload | null = null;

  constructor(options: PluginPopoverWindowControllerOptions) {
    this.options = options;
  }

  /** 返回当前持有弹出卡的所属 `overlay` 复合键。 */
  public getOwnerKey(): string | null {
    return this.ownerKey;
  }

  /** 判断 `webContentsId` 是否属于当前弹出卡窗口。 */
  public ownsWebContentsId(webContentsId: number): boolean {
    return Boolean(this.win && !this.win.isDestroyed() && this.win.webContents.id === webContentsId);
  }

  /** 获取当前弹出卡最新渲染载荷（供宿主壳 `ready` 握手拉取）。 */
  public getLatestPayload(): PluginWindowPopoverBootstrapPayload | null {
    return this.latestPayload;
  }

  /** 打开或更新归属指定 `overlay` 窗口的无头弹出卡，并按屏幕象限自动翻转锚定。 */
  public show(params: {
    readonly ownerKey: string;
    readonly anchorBounds: WindowRect;
    readonly workArea: WindowRect;
    readonly popoverConfig?: PluginWindowPopoverDto | null;
    readonly preferredPlacement?: PopoverPreferredPlacement;
    readonly payload: Omit<PluginWindowPopoverBootstrapPayload, 'placement'>;
  }): { readonly bounds: WindowRect; readonly placement: 'top' | 'bottom' | 'left' | 'right' } {
    const computed = computePopoverBounds(
      params.anchorBounds,
      params.workArea,
      params.popoverConfig,
      params.preferredPlacement ?? 'auto',
    );
    const fullPayload: PluginWindowPopoverBootstrapPayload = {
      ...params.payload,
      placement: computed.placement,
    };
    this.ownerKey = params.ownerKey;
    this.latestPayload = fullPayload;

    const win = this.ensureWindow(computed.bounds);
    if (!win || win.isDestroyed()) {
      return computed;
    }

    if (typeof win.setBounds === 'function') {
      win.setBounds({
        x: computed.bounds.x,
        y: computed.bounds.y,
        width: computed.bounds.width,
        height: computed.bounds.height,
      });
    }
    if (this.ready && !win.webContents.isDestroyed()) {
      win.webContents.send(IPC_PLUGIN_WINDOW.popoverDocument, fullPayload);
    }
    if (typeof win.show === 'function') {
      win.show();
    }
    return computed;
  }

  /** 隐藏弹出卡（若传入 `ownerKey`，仅当归属匹配时才隐藏）。 */
  public hide(ownerKey?: string): void {
    if (ownerKey && this.ownerKey !== ownerKey) {
      return;
    }
    this.latestPayload = null;
    if (this.win && !this.win.isDestroyed()) {
      if (!this.win.webContents.isDestroyed()) {
        this.win.webContents.send(IPC_PLUGIN_WINDOW.popoverDocument, null);
      }
      if (typeof this.win.hide === 'function') {
        this.win.hide();
      }
    }
    this.ownerKey = null;
  }

  /** 销毁弹出卡底层窗口并重置状态。 */
  public dispose(): void {
    this.latestPayload = null;
    this.ownerKey = null;
    this.ready = false;
    if (this.win && !this.win.isDestroyed()) {
      try {
        this.win.destroy();
      } catch {
        // 忽略退出阶段窗口销毁异常
      }
    }
    this.win = null;
  }

  private ensureWindow(bounds: WindowRect): BrowserWindow | null {
    if (this.win && !this.win.isDestroyed()) {
      return this.win;
    }
    const factory =
      this.options.createBrowserWindow ??
      ((opts: BrowserWindowConstructorOptions) => new BrowserWindow(opts));

    const opts: BrowserWindowConstructorOptions = {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      show: false,
      focusable: true,
      alwaysOnTop: true,
      ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
      webPreferences: {
        preload: this.options.preloadPath,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: false,
        backgroundThrottling: false,
      },
    };

    const win = factory(opts);
    markAuxiliaryWindow(win, 'plugin-popover');
    if (typeof win.setAlwaysOnTop === 'function') {
      win.setAlwaysOnTop(true, 'floating');
    }
    if (typeof win.webContents?.setWindowOpenHandler === 'function') {
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    }
    win.on('blur', () => {
      // 失焦即自动隐藏无头气泡
      this.hide();
    });
    win.on('closed', () => {
      if (this.win === win) {
        this.win = null;
        this.ready = false;
        this.ownerKey = null;
      }
    });
    win.webContents?.once?.('did-finish-load', () => {
      this.ready = true;
      if (this.latestPayload && !win.isDestroyed() && !win.webContents.isDestroyed()) {
        win.webContents.send(IPC_PLUGIN_WINDOW.popoverDocument, this.latestPayload);
      }
    });

    this.win = win;
    this.ready = false;
    this.options.loadWindowPage(win, { role: 'popover' });
    return win;
  }
}

// ==============================
// 私有数值钳位辅助
// ==============================

function clampInt(value: number, min: number, max: number): number {
  const rounded = Math.round(value);
  if (rounded < min) return min;
  if (rounded > max) return max;
  return rounded;
}
