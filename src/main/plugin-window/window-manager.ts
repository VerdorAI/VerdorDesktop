/**
 * `[Main]` Electron 插件独立多窗口与悬浮表面引擎（`ui.window@v1` / `host.window@v1`，`design/0091`）。
 *
 * @remarks
 * 本模块仅运行于 Electron `main` 主进程，负责：
 * - 多设备按 `(nodeId, pluginId, windowKey)` 隔离管理独立 `panel` 与全透明 `overlay` 窗口及附属无头 `popoverWin`；
 * - 执行单插件（`<= 3` 含 `overlay <= 1`）与全局（`panel <= 5`、`overlay <= 3`）并发配额、非手势 `15s` 冷却、
 *   `showInactive()` 零抢焦点与本机 `suppressedAutoPopupPlugins` 自动弹窗抑制；
 * - 管理 `HitBitmap` 状态翻转去重穿透、全零掩码 `5s` 中心 `24×24` 保底右键热区与 Linux Wayland 自动降级；
 * - 集成混合 DPI 防漂移主进程拖拽（`PluginWindowDragController`）、权限门控光标极角追踪（`PluginWindowPointerTracker`）、
 *   跨屏防抖几何记忆与热插拔重投影（`PluginWindowPlacementStore`）、不可屏蔽原生逃生右键菜单及
 *   `forNode(nodeId).reportPluginWindowState` 定向状态回执。
 *
 * @packageDocumentation
 */

import path from 'node:path';
import {
  BrowserWindow,
  ipcMain,
  Menu,
  nativeTheme,
  screen as electronScreen,
  type BrowserWindowConstructorOptions,
  type Input,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type MenuItemConstructorOptions,
} from 'electron';
import { IPC_PLUGIN_WINDOW } from '../../shared/contracts/channels';
import type { QuitGuardState } from '../../shared/contracts/apis/quit-guard';
import type { DeviceColorId } from '../../shared/types/connection';
import {
  DEFAULT_COLOR_PALETTE,
  isColorPalette,
  type ColorPalette,
} from '../../shared/types/preferences';
import {
  NATIVE_TASK_MANAGER_PLACEMENT_KEY,
  type AuxiliaryPanelWindowKind,
  type NativePanelViewId,
} from '../../shared/types/task-manager';
import {
  normalizePluginWindowCommandNotice,
  type ClosePluginWindowInput,
  type ClosePluginWindowResult,
  type DockPluginWindowInput,
  type DockPluginWindowResult,
  type GetPluginViewInput,
  type InvokePluginActionInput,
  type ListPluginWindowsInput,
  type ListPluginWindowsResult,
  type OpenPluginWindowInput,
  type OpenPluginWindowResult,
  type PluginInfoDto,
  type PluginOpenWindowInstanceDto,
  type PluginUiNavigateTargetDto,
  type PluginWindowBlueprintDto,
  type PluginWindowBootstrapPayload,
  type PluginWindowChromeModeDto,
  type PluginWindowCommandEvent,
  type PluginWindowContextMenuItemDto,
  type PluginWindowDockedEvent,
  type PluginWindowHitBitmapPayload,
  type PluginWindowInteractiveRegionDto,
  type PluginWindowListChangedEvent,
  type PluginWindowOpenPopoverPayload,
  type PluginWindowPresetDto,
  type PluginWindowSummaryDto,
  type PopOutPluginTabInput,
  type PopOutPluginTabResult,
  type QueryPluginDataInput,
  type SetPluginAutoPopupSuppressedInput,
  type SetPluginAutoPopupSuppressedResult,
  type ToggleAllPluginOverlaysInput,
  type ToggleAllPluginOverlaysResult,
  type UpdatePluginWindowInput,
  type UpdatePluginWindowResult,
} from '../../shared/types/plugin';
import {
  getFocusedAuxiliaryPanelWindow,
  markAuxiliaryWindow,
} from '../app/auxiliary-window';
import type {
  PluginWindowsTraySnapshot,
  PluginWindowTrayItem,
} from '../app/tray';
import type { ConnectionManager } from '../connection-manager';
import { getMainLocale, tMain } from '../i18n';
import { resolveDaemonIdForNode } from '../ipc/node-scope';
import {
  registerPluginOriginBinding,
  updatePluginOriginPermissions,
} from '../protocol/plugin-protocol';
import type { DesktopStore } from '../storage/desktop-store';
import {
  PluginWindowDragController,
  type DragScreenLike,
} from './drag-controller';
import {
  clampBoundsToDisplays,
  clampPluginWindowSize,
  computeNormalizedPlacement,
  NATIVE_TASK_MANAGER_DEFAULT_HEIGHT_PX,
  NATIVE_TASK_MANAGER_DEFAULT_WIDTH_PX,
  NATIVE_TASK_MANAGER_MIN_HEIGHT_PX,
  NATIVE_TASK_MANAGER_MIN_WIDTH_PX,
  OVERLAY_MAX_EDGE_PX,
  OVERLAY_MIN_EDGE_PX,
  PANEL_MAX_WORKAREA_RATIO,
  PANEL_MIN_HEIGHT_PX,
  PANEL_MIN_WIDTH_PX,
  pickBestDisplayForRect,
  PluginWindowPlacementStore,
  resolveInitialPluginWindowBounds,
  type DisplayLike,
  type WindowRect,
} from './placement-store';
import {
  PluginWindowPointerTracker,
  type PointerCursorSourceLike,
} from './pointer-tracker';
import {
  PluginPopoverWindowController,
  type PopoverPreferredPlacement,
} from './popover-window';

// ==============================
// 导出常量、纯判定辅助与管理器配置接口
// ==============================

/** 单 `(nodeId, pluginId)` 同时存活独立窗口硬上限（`design/0091 §2.3`）。 */
export const MAX_WINDOWS_PER_PLUGIN = 3;

/** 单 `(nodeId, pluginId)` 同时存活 `overlay` 窗口上限（`design/0091 §2.2`）。 */
export const MAX_OVERLAYS_PER_PLUGIN = 1;

/** 全局全连接池同时存活 `panel` 独立面板软上限（`design/0091 §2.3`）。 */
export const MAX_GLOBAL_PANEL_WINDOWS = 5;

/** 全局全连接池同时存活 `overlay` 悬浮挂件软上限（`design/0091 §2.3`）。 */
export const MAX_GLOBAL_OVERLAY_WINDOWS = 3;

/** 非用户手势（`userInitiated === false`）后台自动开窗冷却窗口（15 秒）。 */
export const AUTO_POPUP_COOLDOWN_MS = 15_000;

/** `HitBitmap` 持续全零后激活中心 `24×24` 保底右键热区的宽限时长（5 秒）。 */
export const ALL_ZERO_HIT_BITMAP_FALLBACK_MS = 5_000;

/** 全零掩码保底中心热区宽高（24 CSS px）。 */
export const FALLBACK_SAFE_HIT_ZONE_PX = 24;

/** `HitBitmap` 网格最大边长（`64 × 64`）。 */
export const MAX_HIT_BITMAP_DIM = 64;
/** `HitBitmap` 位图载荷最大字节上限（`64 × 64 / 8 = 512 Bytes`）。 */
export const MAX_HIT_BITMAP_BYTES = 512;

/**
 * 探测当前运行环境是否为 Linux Wayland 会话（不支持穿透窗 `mousemove` 转发，`design/0091 §前置风险`）。
 */
export function isLinuxWaylandSession(
  platform: string = process.platform,
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  if (platform !== 'linux') return false;
  if (env.WAYLAND_DISPLAY && env.WAYLAND_DISPLAY.trim().length > 0) return true;
  return (env.XDG_SESSION_TYPE ?? '').trim().toLowerCase() === 'wayland';
}

/**
 * 构造运行期多设备窗口实例复合键 `${nodeId}::${pluginId}::${windowKey}`。
 */
export function buildPluginWindowRuntimeKey(
  nodeId: string,
  pluginId: string,
  windowKey: string,
): string {
  return `${(nodeId || 'local').trim()}::${pluginId.trim()}::${windowKey.trim()}`;
}

/**
 * 判断 `HitBitmap` 字节掩码是否全零（所有有效位均为 `0`），用于防幽灵卡死保底检测。
 */
export function isAllZeroHitBitmap(payload: PluginWindowHitBitmapPayload): boolean {
  const cols = Math.trunc(payload.cols);
  const rows = Math.trunc(payload.rows);
  if (
    !Number.isFinite(cols) ||
    !Number.isFinite(rows) ||
    cols < 1 ||
    rows < 1 ||
    cols > MAX_HIT_BITMAP_DIM ||
    rows > MAX_HIT_BITMAP_DIM
  ) {
    return true;
  }
  if (typeof payload.bitmaskBase64 !== 'string' || !payload.bitmaskBase64.trim()) {
    return true;
  }
  let bytes: Buffer;
  try {
    bytes = Buffer.from(payload.bitmaskBase64, 'base64');
  } catch {
    return true;
  }
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_HIT_BITMAP_BYTES) {
    return true;
  }
  const totalBits = cols * rows;
  const fullBytes = Math.floor(totalBits / 8);
  const remBits = totalBits % 8;
  for (let i = 0; i < Math.min(fullBytes, bytes.byteLength); i += 1) {
    if (bytes[i]! !== 0) return false;
  }
  if (remBits > 0 && fullBytes < bytes.byteLength) {
    const mask = (1 << remBits) - 1;
    if ((bytes[fullBytes]! & mask) !== 0) return false;
  }
  return true;
}

/**
 * 判定坐标点 `(localX, localY)` 是否命中中心 `24×24` 保底右键热区。
 */
export function isPointInCenterFallbackZone(
  localX: number,
  localY: number,
  width: number,
  height: number,
): boolean {
  const half = FALLBACK_SAFE_HIT_ZONE_PX / 2;
  const cx = width / 2;
  const cy = height / 2;
  return (
    localX >= cx - half &&
    localX <= cx + half &&
    localY >= cy - half &&
    localY <= cy + half
  );
}

/** 判断原生键盘事件是否为关闭当前子窗快捷键（macOS `⌘W`、Windows/Linux `Ctrl+W`）。 */
export function isCloseWindowShortcut(
  input: Pick<Input, 'type' | 'key' | 'code' | 'meta' | 'control' | 'alt' | 'shift'>,
  platform: string = process.platform,
): boolean {
  if (input.type !== 'keyDown') return false;
  const isW = input.code === 'KeyW' || (input.key ?? '').toLowerCase() === 'w';
  if (!isW || input.alt || input.shift) return false;
  return platform === 'darwin' ? Boolean(input.meta && !input.control) : Boolean(input.control && !input.meta);
}

/** 最小可测试的屏幕事件源接口切片（兼容 Electron `screen`）。 */
export interface PluginWindowScreenApi extends DragScreenLike, PointerCursorSourceLike {
  on?(event: 'display-removed' | 'display-metrics-changed', listener: (...args: unknown[]) => void): void;
  off?(event: 'display-removed' | 'display-metrics-changed', listener: (...args: unknown[]) => void): void;
  removeListener?(
    event: 'display-removed' | 'display-metrics-changed',
    listener: (...args: unknown[]) => void,
  ): void;
}

/** {@link PluginWindowManager} 构造配置项。 */
export interface PluginWindowManagerOptions {
  /** 主进程连接管理器，用于定向 `forNode(nodeId).reportPluginWindowState` 与设备元数据查询。 */
  readonly connectionManager: ConnectionManager;
  /** 本地非密存储实例（默认取 `connectionManager.getStore()`）。 */
  readonly store?: DesktopStore;
  /** 极简预加载脚本绝对路径（默认 `path.join(__dirname, '../preload/plugin-window.cjs')`）。 */
  readonly preloadPath?: string;
  /** 生产态独立窗口 HTML 入口路径（默认 `path.join(__dirname, '../renderer/plugin-window.html')`）。 */
  readonly rendererHtmlPath?: string;
  /** 开发态 Vite Dev Server 根地址（默认读取 `process.env.VERDOR_RENDERER_URL`）。 */
  readonly devRendererUrl?: string | null;
  /** 聚焦主工作台窗口回调。 */
  readonly focusMainWindow?: () => void;
  /** 窗口列表或全局悬浮显隐变化时回调（用于推送主工作台与刷新托盘菜单）。 */
  readonly onListChanged?: (event: PluginWindowListChangedEvent) => void;
  /** 独立 `panel` 窗口一键收拢回主工作台右侧栏时的回调。 */
  readonly onDocked?: (event: PluginWindowDockedEvent) => void;
  /** 独立窗口请求主工作台跳转原生文件/变更面板的回调。 */
  readonly onUiNavigate?: (payload: {
    readonly nodeId: string;
    readonly pluginId: string;
    readonly workspaceRoot: string;
    readonly target: PluginUiNavigateTargetDto;
  }) => void;
  /** 独立窗口请求向主工作台输入框插入引用文本的回调。 */
  readonly onComposeQuote?: (payload: {
    readonly nodeId: string;
    readonly pluginId: string;
    readonly text: string;
  }) => void;
  /** 可选自定义 `BrowserWindow` 构造器（供单元测试注入 Mock）。 */
  readonly createBrowserWindow?: (opts: BrowserWindowConstructorOptions) => BrowserWindow;
  /** 可选自定义屏幕 API（供单元测试注入多屏/混合 DPI Mock）。 */
  readonly screenApi?: PluginWindowScreenApi;
  /** 可选自定义环境变量与平台标识（供 Wayland / macOS / Windows 单元测试）。 */
  readonly platform?: NodeJS.Platform;
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** 可选确定性时钟源。 */
  readonly now?: () => number;
  /** 可选防抖落盘延迟毫秒数（默认 `250`）。 */
  readonly placementDebounceMs?: number;
  /** 是否注册 `ipcMain` 通道监听（默认 `true`；单测多实例可设为 `false`）。 */
  readonly registerIpc?: boolean;
}

// ==============================
// 私有运行期窗口实例状态记录
// ==============================

interface ManagedPluginWindow {
  readonly id: string;
  readonly runtimeKey: string;
  /** 窗口归属分类：开放插件（`'plugin'`）与原生内置面板（`'native'`，享六处严格隔离护栏）。 */
  readonly windowKind: AuxiliaryPanelWindowKind;
  readonly nativeViewId?: NativePanelViewId;
  targetNodeId?: string;
  readonly rawPlacementKey?: string;
  readonly nodeId: string;
  readonly daemonId: string;
  readonly pluginId: string;
  readonly pluginDisplayName: string;
  readonly pluginIcon: string;
  readonly windowKey: string;
  readonly preset: PluginWindowPresetDto;
  readonly uiMode: 'declarative' | 'html';
  readonly chromeMode: PluginWindowChromeModeDto;
  readonly workspaceRoot: string;
  readonly sessionId: string;
  readonly blueprint?: PluginWindowBlueprintDto;
  readonly win: BrowserWindow;
  readonly webContentsId: number | null;
  title: string;
  viewId: string;
  entry: string;
  iframeUrl: string;
  expectedOrigin: string;
  originHash: string;
  initialState?: Readonly<Record<string, unknown>>;
  alwaysOnTop: boolean;
  resizable: boolean;
  allowDockToRightSide: boolean;
  autoOpenedNotice: boolean;
  grantedPermissions: string[];
  summary: PluginWindowSummaryDto | null;
  viewRefreshSeq: number;
  contentProtectionByPlugin: boolean;
  dockedEdge: 'left' | 'right' | null;
  lockedWidth: number;
  lockedHeight: number;
  visible: boolean;
  focused: boolean;
  ready: boolean;
  lastIgnoreMouseEvents: boolean | null;
  interactiveRegions: readonly PluginWindowInteractiveRegionDto[];
  allZeroBitmapSinceMs: number | null;
  allZeroFallbackTimer: ReturnType<typeof setTimeout> | null;
  allZeroFallbackActive: boolean;
  customMenuItems: readonly PluginWindowContextMenuItemDto[];
  pointerVectorSubscribed: boolean;
}

const INITIAL_PANEL_BACKGROUNDS: Record<ColorPalette, { readonly light: string; readonly dark: string }> = {
  qinqi: { light: '#f7f6f3', dark: '#141413' },
  moon: { light: '#f6f5f1', dark: '#121419' },
};

const NATIVE_TASK_MANAGER_BLUEPRINT: PluginWindowBlueprintDto = {
  windowKey: 'task-manager',
  preset: 'panel',
  title: '任务管理器',
  icon: 'activity',
  autoOpenOnEnable: false,
  allowPopOutFromTab: false,
  uiMode: 'declarative',
  entry: '',
  viewId: 'task-manager',
  staticViewPath: '',
  chromeMode: 'standard',
  defaultWidth: NATIVE_TASK_MANAGER_DEFAULT_WIDTH_PX,
  defaultHeight: NATIVE_TASK_MANAGER_DEFAULT_HEIGHT_PX,
  minWidth: NATIVE_TASK_MANAGER_MIN_WIDTH_PX,
  minHeight: NATIVE_TASK_MANAGER_MIN_HEIGHT_PX,
  maxWidth: 0,
  maxHeight: 0,
  resizable: true,
  alwaysOnTop: false,
  transparent: false,
  clickThrough: 'none',
  snapToEdge: false,
  showOnAllWorkspaces: false,
};

// ==============================
// 导出独立多窗口管理器主类
// ==============================

/**
 * `[Main]` 统一编排开放插件 `panel` 独立新面板、`overlay` 全透明悬浮挂件与独立 `popoverWin` 的生命周期引擎。
 */
export class PluginWindowManager {
  private readonly connectionManager: ConnectionManager;
  private readonly store: DesktopStore;
  private readonly placementStore: PluginWindowPlacementStore;
  private readonly dragController: PluginWindowDragController;
  private readonly pointerTracker: PluginWindowPointerTracker;
  private readonly popoverController: PluginPopoverWindowController;
  private readonly screenApi: PluginWindowScreenApi;
  private readonly preloadPath: string;
  private readonly rendererHtmlPath: string;
  private readonly devRendererUrl: string | null;
  private readonly platform: NodeJS.Platform;
  private readonly waylandSession: boolean;
  private readonly now: () => number;
  private readonly createBrowserWindow: (opts: BrowserWindowConstructorOptions) => BrowserWindow;
  private readonly callbacks: Pick<
    PluginWindowManagerOptions,
    'focusMainWindow' | 'onListChanged' | 'onDocked' | 'onUiNavigate' | 'onComposeQuote'
  >;

  private readonly instances = new Map<string, ManagedPluginWindow>();
  private readonly instancesByWebContentsId = new Map<number, ManagedPluginWindow>();
  private readonly pluginCatalog = new Map<string, PluginInfoDto>();
  private readonly lastAutoPopupAtByPlugin = new Map<string, number>();

  private overlaysHidden = false;
  private screenLocked = false;
  private computerUseActive = false;
  private ipcRegistered = false;
  private screenListenersBound = false;
  private disposed = false;

  private readonly boundDisplayRemoved = () => {
    this.reprojectAllWindowsToDisplays();
  };
  private readonly boundDisplayMetricsChanged = () => {
    this.dragController.handleDisplayMetricsChanged();
    this.reprojectAllWindowsToDisplays();
  };

  constructor(options: PluginWindowManagerOptions) {
    this.connectionManager = options.connectionManager;
    this.store = options.store ?? options.connectionManager.getStore();
    this.placementStore = new PluginWindowPlacementStore(
      this.store,
      options.placementDebounceMs,
    );
    this.overlaysHidden = this.placementStore.isOverlaysHidden();
    this.screenApi = options.screenApi ?? (electronScreen as unknown as PluginWindowScreenApi);
    this.platform = options.platform ?? process.platform;
    this.waylandSession = isLinuxWaylandSession(this.platform, options.env ?? process.env);
    this.now = options.now ?? (() => Date.now());
    this.preloadPath = options.preloadPath ?? path.join(__dirname, '../preload/plugin-window.cjs');
    this.rendererHtmlPath =
      options.rendererHtmlPath ?? path.join(__dirname, '../renderer/plugin-window.html');
    const rawDevUrl =
      options.devRendererUrl !== undefined
        ? (options.devRendererUrl ?? '').trim()
        : (process.env.VERDOR_RENDERER_URL ?? '').trim();
    this.devRendererUrl = rawDevUrl.length > 0 ? rawDevUrl : null;
    this.createBrowserWindow =
      options.createBrowserWindow ??
      ((opts: BrowserWindowConstructorOptions) => new BrowserWindow(opts));
    this.callbacks = {
      focusMainWindow: options.focusMainWindow,
      onListChanged: options.onListChanged,
      onDocked: options.onDocked,
      onUiNavigate: options.onUiNavigate,
      onComposeQuote: options.onComposeQuote,
    };

    this.dragController = new PluginWindowDragController({
      screenApi: this.screenApi,
      now: this.now,
    });
    this.pointerTracker = new PluginWindowPointerTracker({
      cursorSource: this.screenApi,
      now: this.now,
    });
    this.popoverController = new PluginPopoverWindowController({
      preloadPath: this.preloadPath,
      loadWindowPage: (win, query) => this.loadPluginWindowPage(win, query),
      createBrowserWindow: this.createBrowserWindow,
    });

    this.bindScreenListeners();
    if (options.registerIpc !== false) {
      this.registerInternalIpcHandlers();
    }
  }

  /** 返回当前环境是否为 Linux Wayland 降级态（用于测试与诊断核验）。 */
  public isWaylandDegraded(): boolean {
    return this.waylandSession;
  }

  /**
   * 同步缓存指定节点的插件清单蓝图与已授权限目录，供子窗/Daemon 仅凭 `blueprintKey` 拉起窗口时完整还原蓝图（P0-4）。
   */
  public syncPluginCatalog(
    nodeId: string | undefined,
    plugins: readonly PluginInfoDto[] | undefined,
  ): void {
    if (!Array.isArray(plugins)) return;
    const resolvedNode = this.resolveNodeId(nodeId);
    for (const p of plugins) {
      if (!p?.pluginId) continue;
      this.upsertPluginCatalogEntry(resolvedNode, p);
    }
  }

  /** 新增或更新单条插件清单蓝图与已授权限缓存，并同步刷新该插件已开窗口的权限。 */
  public upsertPluginCatalogEntry(
    nodeId: string | undefined,
    plugin: PluginInfoDto | null | undefined,
  ): void {
    if (!plugin?.pluginId) return;
    const resolvedNode = this.resolveNodeId(nodeId);
    const cleanId = plugin.pluginId.trim().toLowerCase();
    if (!cleanId) return;
    this.pluginCatalog.set(`${resolvedNode}::${cleanId}`, plugin);
    const perms = [...(plugin.grantedPermissions ?? [])];
    for (const item of this.instances.values()) {
      if (item.windowKind !== 'plugin') continue;
      if (item.nodeId !== resolvedNode || item.pluginId !== cleanId) continue;
      item.grantedPermissions = perms;
      if (item.originHash) {
        updatePluginOriginPermissions(item.originHash, perms);
      }
      this.pushContextToWindow(item);
    }
  }

  /** 读取缓存的插件已授权限列表（供 `pluginBuildAssetUrl` 提前透传 `window:wasm_eval` 等权限）。 */
  public getCachedPluginPermissions(
    nodeId: string | undefined,
    pluginId: string,
  ): readonly string[] | undefined {
    const resolvedNode = this.resolveNodeId(nodeId);
    const cleanId = (pluginId ?? '').trim().toLowerCase();
    if (!cleanId) return undefined;
    return this.pluginCatalog.get(`${resolvedNode}::${cleanId}`)?.grantedPermissions;
  }

  private lookupCatalogEntry(
    nodeId: string,
    pluginId: string,
  ): PluginInfoDto | undefined {
    const exact = this.pluginCatalog.get(`${nodeId}::${pluginId}`);
    if (exact) return exact;
    for (const [key, entry] of this.pluginCatalog.entries()) {
      if (key.endsWith(`::${pluginId}`)) return entry;
    }
    return undefined;
  }

  private resolveBlueprintFromCatalog(
    catalogEntry: PluginInfoDto | undefined,
    windowKey: string,
    blueprintKey?: string,
  ): PluginWindowBlueprintDto | undefined {
    const list = catalogEntry?.windows;
    if (!list || list.length === 0) return undefined;
    const cleanBpKey = (blueprintKey ?? '').trim();
    if (cleanBpKey) {
      const byBp = list.find((item) => item.windowKey === cleanBpKey);
      if (byBp) return byBp;
    }
    return list.find((item) => item.windowKey === windowKey);
  }

  /**
   * 打开或激活一个插件独立窗口或透明悬浮挂件（支持多设备 `(nodeId, pluginId, windowKey)` 隔离）。
   */
  public openWindow(input: OpenPluginWindowInput): OpenPluginWindowResult {
    if (this.disposed) {
      return { ok: false, errorReason: 'INTERNAL' };
    }
    const pluginId = (input.pluginId ?? '').trim().toLowerCase();
    const windowKey = (input.windowKey ?? '').trim();
    if (!pluginId || !windowKey) {
      return { ok: false, errorReason: 'INVALID_ARGUMENT' };
    }

    const nodeId = this.resolveNodeId(input.nodeId);
    const daemonId = this.resolveDaemonId(nodeId, input.daemonId);
    const runtimeKey = buildPluginWindowRuntimeKey(nodeId, pluginId, windowKey);
    const userInitiated = input.userInitiated !== false;

    // 1. 已打开相同 (nodeId, pluginId, windowKey) -> 直接复用更新而不额外消耗配额
    const existing = this.instances.get(runtimeKey);
    if (existing && !existing.win.isDestroyed()) {
      if (input.title?.trim()) {
        existing.title = input.title.trim();
        existing.win.setTitle?.(existing.title);
      }
      if (input.viewId?.trim()) {
        existing.viewId = input.viewId.trim();
      }
      if (input.initialState !== undefined) {
        existing.initialState = input.initialState;
      }
      if (typeof input.alwaysOnTop === 'boolean') {
        this.applyAlwaysOnTop(existing, input.alwaysOnTop);
      }
      if (input.grantedPermissions) {
        existing.grantedPermissions = [...input.grantedPermissions];
        if (existing.originHash) {
          updatePluginOriginPermissions(existing.originHash, existing.grantedPermissions);
        }
      }
      if (input.width && input.height) {
        this.resizeManagedWindow(existing, input.width, input.height);
      }
      if (existing.preset === 'overlay' && this.overlaysHidden && !userInitiated) {
        existing.visible = false;
      } else {
        if (existing.preset === 'overlay' && this.overlaysHidden && userInitiated) {
          this.overlaysHidden = false;
          this.placementStore.setOverlaysHidden(false);
        }
        this.showManagedWindow(existing, userInitiated);
      }
      this.pushContextToWindow(existing);
      this.emitListAndReportState(existing.nodeId, existing.pluginId, existing.workspaceRoot);
      return { ok: true, window: this.toInstanceDto(existing) };
    }

    const catalogEntry = this.lookupCatalogEntry(nodeId, pluginId);
    const blueprint =
      input.blueprint ??
      this.resolveBlueprintFromCatalog(catalogEntry, windowKey, input.blueprintKey);
    const preset: PluginWindowPresetDto =
      input.preset === 'overlay' || (!input.preset && blueprint?.preset === 'overlay')
        ? 'overlay'
        : 'panel';

    // 2. 非手势后台自动开窗护栏：本机抑制名单 + 15s 冷却限流
    if (!userInitiated) {
      if (this.placementStore.isAutoPopupSuppressed(daemonId, pluginId)) {
        return { ok: false, errorReason: 'PLUGIN_WINDOW_FORBIDDEN', suppressed: true };
      }
      const cooldownKey = `${nodeId}::${pluginId}`;
      const lastAt = this.lastAutoPopupAtByPlugin.get(cooldownKey) ?? -Infinity;
      const nowMs = this.now();
      if (nowMs - lastAt < AUTO_POPUP_COOLDOWN_MS) {
        return { ok: false, errorReason: 'PLUGIN_WINDOW_RATE_LIMITED' };
      }
    }

    // 3. 并发配额硬校验（单 (nodeId, pluginId) <= 3 含 overlay <= 1；全局 panel <= 5、overlay <= 3）
    const quotaError = this.checkOpenQuota(nodeId, pluginId, preset);
    if (quotaError) {
      return { ok: false, errorReason: quotaError };
    }

    // 4. 解析初始几何与跨屏级联位置
    const displays = this.getDisplays();
    const primary = this.getPrimaryDisplay(displays);
    const savedPlacement = this.placementStore.getPlacement(daemonId, pluginId, windowKey);
    const cascadeIndex =
      preset === 'overlay' && !savedPlacement
        ? this.countSamePluginOverlaysAcrossOtherNodes(nodeId, pluginId, windowKey)
        : 0;
    const initialBounds = resolveInitialPluginWindowBounds({
      preset,
      blueprint,
      preferredWidth: input.width,
      preferredHeight: input.height,
      savedPlacement,
      displays,
      primaryDisplay: primary,
      cascadeIndex,
    });

    const uiMode: 'declarative' | 'html' =
      input.uiMode === 'html' || (!input.uiMode && blueprint?.uiMode === 'html')
        ? 'html'
        : 'declarative';
    const chromeMode: PluginWindowChromeModeDto =
      input.chromeMode === 'frameless' || (!input.chromeMode && blueprint?.chromeMode === 'frameless')
        ? 'frameless'
        : 'standard';
    const resizable =
      preset === 'overlay'
        ? false
        : typeof input.resizable === 'boolean'
          ? input.resizable
          : blueprint?.resizable !== false;
    const alwaysOnTop =
      typeof input.alwaysOnTop === 'boolean'
        ? input.alwaysOnTop
        : typeof savedPlacement?.alwaysOnTop === 'boolean'
          ? savedPlacement.alwaysOnTop
          : preset === 'overlay'
            ? true
            : Boolean(blueprint?.alwaysOnTop);
    const workspaceRoot = (input.workspaceRoot ?? '').trim();
    const entry = (input.entry ?? blueprint?.entry ?? '').trim() || 'index.html';
    const viewId = (input.viewId ?? blueprint?.viewId ?? '').trim() || windowKey;
    const title =
      (input.title ?? blueprint?.title ?? '').trim() ||
      (input.pluginDisplayName ?? catalogEntry?.displayName ?? '').trim() ||
      pluginId;
    const grantedPermissions = [
      ...(input.grantedPermissions ?? catalogEntry?.grantedPermissions ?? []),
    ];

    // 5. 若为 HTML 沙箱模式，登记独占 26-hex originHash 绑定（并透传 window:wasm_eval 权限）
    let iframeUrl = '';
    let expectedOrigin = '';
    let originHash = '';
    if (uiMode === 'html') {
      const bound = registerPluginOriginBinding({
        nodeId,
        daemonId,
        pluginId,
        entry,
        workspaceRoot,
        grantedPermissions,
      });
      iframeUrl = bound.url;
      expectedOrigin = bound.expectedOrigin;
      originHash = bound.originHash;
    }

    // 6. 构造独立 BrowserWindow（严格强制沙盒零 nodeIntegration、backgroundThrottling: false）
    const targetDisplay = pickBestDisplayForRect(initialBounds, displays, primary);
    const maxWorkW = Math.max(
      PANEL_MIN_WIDTH_PX,
      Math.floor(targetDisplay.workArea.width * PANEL_MAX_WORKAREA_RATIO),
    );
    const maxWorkH = Math.max(
      PANEL_MIN_HEIGHT_PX,
      Math.floor(targetDisplay.workArea.height * PANEL_MAX_WORKAREA_RATIO),
    );

    const isOverlay = preset === 'overlay';
    const windowOptions: BrowserWindowConstructorOptions = isOverlay
      ? {
          x: initialBounds.x,
          y: initialBounds.y,
          width: initialBounds.width,
          height: initialBounds.height,
          minWidth: OVERLAY_MIN_EDGE_PX,
          minHeight: OVERLAY_MIN_EDGE_PX,
          maxWidth: OVERLAY_MAX_EDGE_PX,
          maxHeight: OVERLAY_MAX_EDGE_PX,
          frame: false,
          transparent: true,
          backgroundColor: '#00000000',
          hasShadow: false,
          resizable: false,
          movable: true,
          acceptFirstMouse: true,
          minimizable: false,
          maximizable: false,
          fullscreenable: false,
          skipTaskbar: true,
          focusable: false,
          alwaysOnTop: true,
          show: false,
          title,
          ...(this.platform === 'darwin' ? { type: 'panel' } : {}),
          webPreferences: {
            preload: this.preloadPath,
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false,
            spellcheck: false,
            backgroundThrottling: false,
          },
        }
      : {
          x: initialBounds.x,
          y: initialBounds.y,
          width: initialBounds.width,
          height: initialBounds.height,
          minWidth: Math.max(PANEL_MIN_WIDTH_PX, blueprint?.minWidth || PANEL_MIN_WIDTH_PX),
          minHeight: Math.max(PANEL_MIN_HEIGHT_PX, blueprint?.minHeight || PANEL_MIN_HEIGHT_PX),
          maxWidth:
            blueprint?.maxWidth && blueprint.maxWidth > 0
              ? Math.min(maxWorkW, blueprint.maxWidth)
              : maxWorkW,
          maxHeight:
            blueprint?.maxHeight && blueprint.maxHeight > 0
              ? Math.min(maxWorkH, blueprint.maxHeight)
              : maxWorkH,
          frame: false,
          transparent: false,
          backgroundColor: this.resolvePanelBackgroundColor(),
          resizable,
          focusable: true,
          alwaysOnTop,
          show: false,
          title,
          webPreferences: {
            preload: this.preloadPath,
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false,
            spellcheck: false,
            backgroundThrottling: false,
          },
        };

    const win = this.createBrowserWindow(windowOptions);
    markAuxiliaryWindow(win, isOverlay ? 'plugin-overlay' : 'plugin-panel');

    const managed: ManagedPluginWindow = {
      id: runtimeKey,
      runtimeKey,
      windowKind: 'plugin',
      nodeId,
      daemonId,
      pluginId,
      pluginDisplayName:
        (input.pluginDisplayName ?? catalogEntry?.displayName ?? '').trim() || pluginId,
      pluginIcon:
        (input.pluginIcon ?? blueprint?.icon ?? catalogEntry?.rightSide?.icon ?? '').trim(),
      windowKey,
      preset,
      uiMode,
      chromeMode,
      workspaceRoot,
      sessionId: (input.sessionId ?? '').trim(),
      blueprint,
      win,
      webContentsId: typeof win.webContents?.id === 'number' ? win.webContents.id : null,
      title,
      viewId,
      entry,
      iframeUrl,
      expectedOrigin,
      originHash,
      initialState: input.initialState,
      alwaysOnTop,
      resizable,
      allowDockToRightSide:
        preset === 'panel' &&
        (Boolean(input.allowDockToRightSide) || Boolean(blueprint?.allowPopOutFromTab)),
      autoOpenedNotice: !userInitiated,
      grantedPermissions,
      summary: null,
      viewRefreshSeq: 0,
      contentProtectionByPlugin: false,
      dockedEdge: savedPlacement?.dockedEdge ?? null,
      lockedWidth: initialBounds.width,
      lockedHeight: initialBounds.height,
      visible: false,
      focused: false,
      ready: false,
      lastIgnoreMouseEvents: null,
      interactiveRegions: [],
      allZeroBitmapSinceMs: null,
      allZeroFallbackTimer: null,
      allZeroFallbackActive: false,
      customMenuItems: [],
      pointerVectorSubscribed: false,
    };

    // 7. 绑定置顶上限（恒 <= 'floating'）、多桌面可见与录屏保护
    this.applyAlwaysOnTop(managed, alwaysOnTop);
    if (isOverlay && (blueprint?.showOnAllWorkspaces ?? true)) {
      win.setVisibleOnAllWorkspaces?.(true, {
        visibleOnFullScreen: true,
        ...(this.platform === 'darwin' ? { skipTransformProcessType: true } : {}),
      });
    } else if (!isOverlay && blueprint?.showOnAllWorkspaces) {
      win.setVisibleOnAllWorkspaces?.(true, {
        visibleOnFullScreen: true,
        ...(this.platform === 'darwin' ? { skipTransformProcessType: true } : {}),
      });
    }
    this.syncContentProtection(managed);

    // 8. 注册安全导航拦截、⌘W/Ctrl+W 仅关当前子窗与几何防抖落盘
    this.attachWindowLifecycleListeners(managed);

    this.instances.set(runtimeKey, managed);
    if (typeof win.webContents?.id === 'number') {
      this.instancesByWebContentsId.set(win.webContents.id, managed);
    }

    if (!userInitiated) {
      this.lastAutoPopupAtByPlugin.set(`${nodeId}::${pluginId}`, this.now());
    }

    // 9. 加载统一轻量多页入口 plugin-window.html
    this.loadPluginWindowPage(win, {
      role: 'window',
      preset,
      mode: uiMode,
      windowId: runtimeKey,
    });

    if (isOverlay && this.overlaysHidden && !userInitiated) {
      managed.visible = false;
    } else {
      if (isOverlay && this.overlaysHidden && userInitiated) {
        this.overlaysHidden = false;
        this.placementStore.setOverlaysHidden(false);
      }
      this.showManagedWindow(managed, userInitiated);
    }

    this.emitListAndReportState(nodeId, pluginId, workspaceRoot);
    return { ok: true, window: this.toInstanceDto(managed) };
  }

  /** 更新已打开插件独立窗口的标题、尺寸、置顶、可见性、录屏保护或状态摘要。 */
  public updateWindow(input: UpdatePluginWindowInput): UpdatePluginWindowResult {
    const nodeId = this.resolveNodeId(input.nodeId);
    const runtimeKey = buildPluginWindowRuntimeKey(nodeId, input.pluginId, input.windowKey);
    const managed = this.instances.get(runtimeKey);
    if (!managed || managed.win.isDestroyed()) {
      return { ok: false, errorReason: 'PLUGIN_WINDOW_NOT_FOUND' };
    }

    if (typeof input.title === 'string' && input.title.trim()) {
      managed.title = input.title.trim();
      managed.win.setTitle?.(managed.title);
    }
    if (
      typeof input.width === 'number' &&
      Number.isFinite(input.width) &&
      input.width > 0 &&
      typeof input.height === 'number' &&
      Number.isFinite(input.height) &&
      input.height > 0
    ) {
      this.resizeManagedWindow(managed, input.width, input.height);
    }
    if (typeof input.alwaysOnTop === 'boolean') {
      this.applyAlwaysOnTop(managed, input.alwaysOnTop);
    }
    if (typeof input.contentProtection === 'boolean') {
      managed.contentProtectionByPlugin = input.contentProtection;
      this.syncContentProtection(managed);
    }
    if (input.summary !== undefined) {
      managed.summary = input.summary;
      managed.viewRefreshSeq += 1;
    } else if (input.refreshView) {
      managed.viewRefreshSeq += 1;
    }
    if (typeof input.visible === 'boolean') {
      if (input.visible) {
        this.showManagedWindow(managed, false);
      } else {
        this.dragController.endDrag(managed.runtimeKey);
        managed.visible = false;
        managed.win.hide?.();
        this.popoverController.hide(managed.runtimeKey);
      }
    }

    this.pushContextToWindow(managed);
    this.emitListAndReportState(managed.nodeId, managed.pluginId, managed.workspaceRoot);
    return { ok: true, window: this.toInstanceDto(managed) };
  }

  /**
   * 单实例幂等唤出或聚焦 Verdor 原生内置独立面板窗口（当前支持 `'task-manager'`，`design/0101`）。
   *
   * @remarks
   * 100% 复用 `panel` 独立窗口构造（`frame: false`、`plugin-window.html?kind=native&view=task-manager`、
   * `dist/preload/plugin-window.cjs`、`placement-store` 原始键 `'native::task-manager'`、`⌘W`/`Ctrl+W` 与
   * `QuitGuard` 广播），同时经由 `windowKind: 'native'` 与插件窗口六大逻辑完全隔离。
   */
  public async openNativePanel(
    viewId: NativePanelViewId,
    opts?: { readonly nodeId?: string },
  ): Promise<void> {
    if (this.disposed) return;
    if (viewId !== 'task-manager') return;

    const runtimeKey = NATIVE_TASK_MANAGER_PLACEMENT_KEY;
    const requestedNodeId = opts?.nodeId?.trim() || '';
    const resolvedTargetNodeId = requestedNodeId || this.resolveNodeId(undefined);

    const existing = this.instances.get(runtimeKey);
    if (existing && !existing.win.isDestroyed()) {
      if (existing.win.isMinimized?.()) {
        existing.win.restore?.();
      }
      if (requestedNodeId && requestedNodeId !== existing.targetNodeId) {
        existing.targetNodeId = requestedNodeId;
        this.pushContextToWindow(existing);
      }
      this.showManagedWindow(existing, true);
      return;
    }

    const displays = this.getDisplays();
    const primary = this.getPrimaryDisplay(displays);
    const savedPlacement = this.placementStore.getPlacementByRawKey(NATIVE_TASK_MANAGER_PLACEMENT_KEY);
    const initialBounds = resolveInitialPluginWindowBounds({
      preset: 'panel',
      blueprint: NATIVE_TASK_MANAGER_BLUEPRINT,
      savedPlacement,
      displays,
      primaryDisplay: primary,
    });

    const targetDisplay = pickBestDisplayForRect(initialBounds, displays, primary);
    const maxWorkW = Math.max(
      NATIVE_TASK_MANAGER_MIN_WIDTH_PX,
      Math.floor(targetDisplay.workArea.width * PANEL_MAX_WORKAREA_RATIO),
    );
    const maxWorkH = Math.max(
      NATIVE_TASK_MANAGER_MIN_HEIGHT_PX,
      Math.floor(targetDisplay.workArea.height * PANEL_MAX_WORKAREA_RATIO),
    );
    const alwaysOnTop = Boolean(savedPlacement?.alwaysOnTop);
    const title = tMain('nav:menu.taskManager');

    const windowOptions: BrowserWindowConstructorOptions = {
      x: initialBounds.x,
      y: initialBounds.y,
      width: initialBounds.width,
      height: initialBounds.height,
      minWidth: NATIVE_TASK_MANAGER_MIN_WIDTH_PX,
      minHeight: NATIVE_TASK_MANAGER_MIN_HEIGHT_PX,
      maxWidth: maxWorkW,
      maxHeight: maxWorkH,
      frame: false,
      transparent: false,
      backgroundColor: this.resolvePanelBackgroundColor(),
      resizable: true,
      focusable: true,
      alwaysOnTop,
      show: false,
      title,
      webPreferences: {
        preload: this.preloadPath,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: false,
        backgroundThrottling: false,
      },
    };

    const win = this.createBrowserWindow(windowOptions);
    markAuxiliaryWindow(win, 'native-panel');

    const managed: ManagedPluginWindow = {
      id: runtimeKey,
      runtimeKey,
      windowKind: 'native',
      nativeViewId: viewId,
      targetNodeId: resolvedTargetNodeId,
      rawPlacementKey: NATIVE_TASK_MANAGER_PLACEMENT_KEY,
      nodeId: resolvedTargetNodeId,
      daemonId: this.resolveDaemonId(resolvedTargetNodeId),
      pluginId: '',
      pluginDisplayName: title,
      pluginIcon: 'activity',
      windowKey: viewId,
      preset: 'panel',
      uiMode: 'declarative',
      chromeMode: 'standard',
      workspaceRoot: '',
      sessionId: '',
      blueprint: NATIVE_TASK_MANAGER_BLUEPRINT,
      win,
      webContentsId: typeof win.webContents?.id === 'number' ? win.webContents.id : null,
      title,
      viewId,
      entry: '',
      iframeUrl: '',
      expectedOrigin: '',
      originHash: '',
      alwaysOnTop,
      resizable: true,
      allowDockToRightSide: false,
      autoOpenedNotice: false,
      grantedPermissions: [],
      summary: null,
      viewRefreshSeq: 0,
      contentProtectionByPlugin: false,
      dockedEdge: null,
      lockedWidth: initialBounds.width,
      lockedHeight: initialBounds.height,
      visible: false,
      focused: false,
      ready: false,
      lastIgnoreMouseEvents: null,
      interactiveRegions: [],
      allZeroBitmapSinceMs: null,
      allZeroFallbackTimer: null,
      allZeroFallbackActive: false,
      customMenuItems: [],
      pointerVectorSubscribed: false,
    };

    this.applyAlwaysOnTop(managed, alwaysOnTop);
    this.syncContentProtection(managed);
    this.attachWindowLifecycleListeners(managed);

    this.instances.set(runtimeKey, managed);
    if (typeof win.webContents?.id === 'number') {
      this.instancesByWebContentsId.set(win.webContents.id, managed);
    }

    this.loadPluginWindowPage(win, {
      kind: 'native',
      view: viewId,
      role: 'window',
      preset: 'panel',
      windowId: runtimeKey,
    });

    this.showManagedWindow(managed, true);
  }

  /** 原地更新原生面板窗口当前观测的目标设备节点并推送最新上下文（`design/0101`）。 */
  public setNativePanelTargetNode(win: BrowserWindow, nodeId: string): void {
    const clean = (nodeId ?? '').trim();
    if (!clean) return;
    const managed = this.findNativeManagedByWindow(win);
    if (!managed || managed.win.isDestroyed()) return;
    managed.targetNodeId = clean;
    this.pushContextToWindow(managed);
  }

  /** 读取原生面板窗口当前观测的目标设备节点 ID（非原生窗口返回 `null`）。 */
  public getNativePanelTargetNode(win: BrowserWindow): string | null {
    const managed = this.findNativeManagedByWindow(win);
    if (!managed || managed.win.isDestroyed()) return null;
    return managed.targetNodeId ?? null;
  }

  /** 获取当前存活的原生面板窗口实例（未打开或已销毁时返回 `null`）。 */
  public getNativePanelWindow(viewId: NativePanelViewId = 'task-manager'): BrowserWindow | null {
    const runtimeKey = viewId === 'task-manager' ? NATIVE_TASK_MANAGER_PLACEMENT_KEY : `native::${viewId}`;
    const managed = this.instances.get(runtimeKey);
    if (!managed || managed.windowKind !== 'native' || managed.win.isDestroyed()) {
      return null;
    }
    return managed.win;
  }

  /** 关闭指定独立窗口，或按 `(nodeId, pluginId)` 批量关闭插件窗口（严格跳过原生内置窗口）。 */
  public closeWindow(input: ClosePluginWindowInput = {}): ClosePluginWindowResult {
    const filterNode = input.nodeId?.trim();
    const filterPlugin = input.pluginId?.trim().toLowerCase();
    const filterKey = input.windowKey?.trim();

    const targets: ManagedPluginWindow[] = [];
    for (const item of this.instances.values()) {
      if (item.windowKind !== 'plugin') continue;
      if (filterNode && item.nodeId !== filterNode) continue;
      if (filterPlugin && item.pluginId !== filterPlugin) continue;
      if (filterKey && item.windowKey !== filterKey) continue;
      targets.push(item);
    }

    for (const item of targets) {
      this.destroyManagedWindow(item, true);
    }

    return { ok: true, closedCount: targets.length };
  }

  /** 列出当前存活的插件独立窗口脱敏快照（可按 `nodeId` / `pluginId` / `preset` 过滤，严格跳过原生窗口）。 */
  public listWindows(input: ListPluginWindowsInput = {}): ListPluginWindowsResult {
    const filterNode = input.nodeId?.trim();
    const filterPlugin = input.pluginId?.trim().toLowerCase();
    const filterPreset = input.preset;
    const windows: PluginOpenWindowInstanceDto[] = [];
    for (const item of this.instances.values()) {
      if (item.windowKind !== 'plugin' || item.win.isDestroyed()) continue;
      if (filterNode && item.nodeId !== filterNode) continue;
      if (filterPlugin && item.pluginId !== filterPlugin) continue;
      if (filterPreset && item.preset !== filterPreset) continue;
      windows.push(this.toInstanceDto(item));
    }
    return {
      windows,
      overlaysHidden: this.overlaysHidden,
    };
  }

  /** 将工作台右侧栏插件页签拆出为独立 `panel` 窗口（`allowDockToRightSide: true`）。 */
  public popOutPluginTab(input: PopOutPluginTabInput): PopOutPluginTabResult {
    const res = this.openWindow({
      nodeId: input.nodeId,
      daemonId: input.daemonId,
      pluginId: input.pluginId,
      pluginDisplayName: input.pluginDisplayName,
      pluginIcon: input.pluginIcon,
      workspaceRoot: input.workspaceRoot,
      sessionId: input.sessionId,
      windowKey: input.windowKey?.trim() || 'right-side',
      blueprint: input.blueprint,
      preset: 'panel',
      uiMode: input.uiMode ?? input.blueprint?.uiMode ?? 'declarative',
      chromeMode: input.blueprint?.chromeMode ?? 'standard',
      title: input.title ?? input.blueprint?.title ?? input.pluginDisplayName ?? input.pluginId,
      viewId: input.viewId ?? input.blueprint?.viewId ?? 'main',
      entry: input.entry ?? input.blueprint?.entry,
      initialState: input.initialState,
      userInitiated: true,
      allowDockToRightSide: true,
      grantedPermissions: input.grantedPermissions,
    });
    return {
      ok: res.ok,
      ...(res.window ? { window: res.window } : {}),
      ...(res.errorReason ? { errorReason: res.errorReason } : {}),
    };
  }

  /** 将独立 `panel` 窗口一键收拢回主工作台右侧栏。 */
  public dockPluginWindow(input: DockPluginWindowInput): DockPluginWindowResult {
    const nodeId = this.resolveNodeId(input.nodeId);
    const runtimeKey = buildPluginWindowRuntimeKey(nodeId, input.pluginId, input.windowKey);
    const managed = this.instances.get(runtimeKey);
    if (!managed || managed.windowKind !== 'plugin') {
      return { ok: false, pluginId: input.pluginId, windowKey: input.windowKey };
    }
    const dockedEvent: PluginWindowDockedEvent = {
      nodeId: managed.nodeId,
      pluginId: managed.pluginId,
      windowKey: managed.windowKey,
      workspaceRoot: managed.workspaceRoot,
      viewId: managed.viewId,
    };
    this.destroyManagedWindow(managed, true);
    this.callbacks.onDocked?.(dockedEvent);
    this.callbacks.focusMainWindow?.();
    return {
      ok: true,
      pluginId: dockedEvent.pluginId,
      windowKey: dockedEvent.windowKey,
      viewId: dockedEvent.viewId,
    };
  }

  /** 设置或取消某插件后台自动弹出独立窗口的本机抑制状态。 */
  public setAutoPopupSuppressed(
    input: SetPluginAutoPopupSuppressedInput,
  ): SetPluginAutoPopupSuppressedResult {
    const nodeId = this.resolveNodeId(input.nodeId);
    const daemonId = this.resolveDaemonId(nodeId, input.daemonId);
    const list = this.placementStore.setAutoPopupSuppressed(
      daemonId,
      input.pluginId,
      Boolean(input.suppressed),
    );
    for (const item of this.instances.values()) {
      if (item.windowKind !== 'plugin') continue;
      if (item.daemonId === daemonId && item.pluginId === input.pluginId.trim().toLowerCase()) {
        this.pushContextToWindow(item);
      }
    }
    return {
      ok: true,
      suppressed: Boolean(input.suppressed),
      suppressedAutoPopupPlugins: list,
    };
  }

  /** 一键隐藏或恢复全部插件 `overlay` 悬浮挂件。 */
  public toggleAllOverlays(
    input: ToggleAllPluginOverlaysInput = {},
  ): ToggleAllPluginOverlaysResult {
    const nextHidden = typeof input.hidden === 'boolean' ? input.hidden : !this.overlaysHidden;
    this.overlaysHidden = this.placementStore.setOverlaysHidden(nextHidden);
    let affectedCount = 0;
    const touchedPlugins = new Map<string, { nodeId: string; pluginId: string; workspaceRoot: string }>();

    for (const item of this.instances.values()) {
      if (item.windowKind !== 'plugin' || item.preset !== 'overlay' || item.win.isDestroyed()) continue;
      affectedCount += 1;
      if (this.overlaysHidden) {
        this.dragController.endDrag(item.runtimeKey);
        item.visible = false;
        item.win.hide?.();
        this.popoverController.hide(item.runtimeKey);
      } else {
        this.showManagedWindow(item, false);
      }
      this.pushContextToWindow(item);
      touchedPlugins.set(`${item.nodeId}::${item.pluginId}`, {
        nodeId: item.nodeId,
        pluginId: item.pluginId,
        workspaceRoot: item.workspaceRoot,
      });
    }

    this.pointerTracker.setPaused(this.screenLocked || this.overlaysHidden);
    for (const touched of touchedPlugins.values()) {
      void this.reportWindowStateToDaemon(touched.nodeId, touched.pluginId, touched.workspaceRoot);
    }
    this.emitListChanged();
    return {
      overlaysHidden: this.overlaysHidden,
      affectedCount,
    };
  }

  /** 定位并聚焦（或无焦点显现 `overlay`）指定独立窗口（供托盘子菜单调用）。 */
  public focusWindowByKey(nodeId: string, pluginId: string, windowKey: string): boolean {
    const runtimeKey = buildPluginWindowRuntimeKey(nodeId, pluginId, windowKey);
    const managed = this.instances.get(runtimeKey);
    if (!managed || managed.win.isDestroyed()) return false;
    if (managed.preset === 'overlay' && this.overlaysHidden) {
      this.toggleAllOverlays({ hidden: false });
    }
    if (managed.win.isMinimized?.()) {
      managed.win.restore?.();
    }
    this.showManagedWindow(managed, true);
    return true;
  }

  /**
   * 消费来自守护进程的 `NoticeFrame`：处理 `pluginWindowCommand`（#37）与 `pluginStateChanged` 停用回收。
   */
  public handleNoticeFrame(frame: {
    readonly nodeId?: string;
    readonly payload?: string;
    readonly pluginWindowCommand?: unknown;
    readonly pluginStateChanged?: {
      readonly pluginId?: string;
      readonly enabled?: boolean;
      readonly trusted?: boolean;
      readonly state?: string | number;
    } | null;
  }): void {
    if (this.disposed || !frame) return;
    const nodeId = this.resolveNodeId(frame.nodeId);

    if (frame.payload === 'pluginWindowCommand' && frame.pluginWindowCommand) {
      const cmd: PluginWindowCommandEvent = normalizePluginWindowCommandNotice(
        frame.pluginWindowCommand,
        nodeId,
      );
      if (!cmd.pluginId || !cmd.windowKey) return;
      if (cmd.op === 'close') {
        this.closeWindow({ nodeId, pluginId: cmd.pluginId, windowKey: cmd.windowKey });
        return;
      }
      if (cmd.op === 'update') {
        this.updateWindow({
          nodeId,
          pluginId: cmd.pluginId,
          windowKey: cmd.windowKey,
          ...(cmd.title ? { title: cmd.title } : {}),
          ...(cmd.preferredWidth > 0 && cmd.preferredHeight > 0
            ? { width: cmd.preferredWidth, height: cmd.preferredHeight }
            : {}),
          ...(cmd.alwaysOnTop !== undefined ? { alwaysOnTop: cmd.alwaysOnTop } : {}),
          ...(cmd.visible !== undefined ? { visible: cmd.visible } : {}),
          ...(cmd.summary ? { summary: cmd.summary } : {}),
          refreshView: cmd.refreshView,
        });
        return;
      }
      let initialState: Record<string, unknown> | undefined;
      if (cmd.stateJson) {
        try {
          const parsed = JSON.parse(cmd.stateJson) as unknown;
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            initialState = parsed as Record<string, unknown>;
          }
        } catch {
          // 忽略非法 JSON，不影响窗口打开
        }
      }
      this.openWindow({
        nodeId,
        pluginId: cmd.pluginId,
        workspaceRoot: cmd.workspaceRoot,
        sessionId: cmd.sessionId,
        windowKey: cmd.windowKey,
        blueprintKey: cmd.blueprintKey,
        preset: cmd.preset,
        title: cmd.title,
        viewId: cmd.viewId,
        entry: cmd.entry,
        ...(cmd.entry ? { uiMode: 'html' as const } : {}),
        initialState,
        width: cmd.preferredWidth || undefined,
        height: cmd.preferredHeight || undefined,
        alwaysOnTop: cmd.alwaysOnTop,
        resizable: cmd.resizable,
        userInitiated: cmd.userInitiated,
      });
      return;
    }

    if (frame.payload === 'pluginStateChanged' && frame.pluginStateChanged?.pluginId) {
      const info = frame.pluginStateChanged;
      const stateStr = String(info.state ?? '').toUpperCase();
      const shouldTearDown =
        info.enabled === false ||
        info.trusted === false ||
        stateStr.includes('STOPPED') ||
        stateStr.includes('DISABLED') ||
        stateStr.includes('UNTRUSTED') ||
        stateStr.includes('ERROR');
      if (shouldTearDown) {
        this.closeWindow({ nodeId, pluginId: info.pluginId });
      }
    }
  }

  /**
   * 单台设备断开连接时精确落盘并销毁归属该 `nodeId` 的全部插件独立窗口与弹出卡；
   * 严格跳过 `windowKind !== 'plugin'` 的原生任务管理器窗口（保留静帧并仅推送上下文刷新，绝不销毁）。
   */
  public handleNodeDisconnected(nodeId: string): void {
    const clean = (nodeId ?? '').trim();
    if (!clean) return;
    this.placementStore.flushPendingSaves();
    this.closeWindow({ nodeId: clean });
    for (const item of this.instances.values()) {
      if (item.windowKind !== 'plugin' && !item.win.isDestroyed()) {
        this.pushContextToWindow(item);
      }
    }
  }

  /** Computer Use 截屏期间自动对全部 `overlay` 开启 `setContentProtection(true)`，结束后还原插件原设定。 */
  public setComputerUseActive(active: boolean): void {
    const next = Boolean(active);
    if (this.computerUseActive === next) return;
    this.computerUseActive = next;
    for (const item of this.instances.values()) {
      this.syncContentProtection(item);
    }
  }

  /** 系统锁屏 / 解锁联动：锁屏立即隐藏无头气泡并暂停光标追踪器，推送最新 `powerState`。 */
  public handleScreenLockChanged(locked: boolean): void {
    this.screenLocked = Boolean(locked);
    if (this.screenLocked) {
      this.popoverController.hide();
      for (const item of this.instances.values()) {
        this.dragController.endDrag(item.runtimeKey);
      }
    }
    this.pointerTracker.setPaused(this.screenLocked || this.overlaysHidden);
    this.broadcastContextRefresh();
  }

  /** 语言、主题、配色或动效偏好变更时同步推送全部存活独立窗口（含原生面板窗口）。 */
  public broadcastContextRefresh(): void {
    for (const item of this.instances.values()) {
      if (item.win.isDestroyed()) continue;
      if (item.windowKind === 'native' && item.nativeViewId === 'task-manager') {
        item.title = tMain('nav:menu.taskManager');
        item.win.setTitle?.(item.title);
      }
      this.pushContextToWindow(item);
    }
  }

  /** 将退出防误触状态单播同步至当前聚焦的 `plugin-panel` 窗口（主窗隐藏时副屏打字同样有防误退提示）。 */
  public broadcastQuitGuardStateToFocusedPanel(state: QuitGuardState): void {
    const focusedPanel = getFocusedAuxiliaryPanelWindow();
    if (!focusedPanel || focusedPanel.isDestroyed() || focusedPanel.webContents.isDestroyed()) {
      return;
    }
    focusedPanel.webContents.send(IPC_PLUGIN_WINDOW.quitGuardState, state);
  }

  /**
   * 面向 `overlay` 窗口的去重动态点击穿透更新：仅在布尔状态发生翻转时才调用 `setIgnoreMouseEvents`；
   * Linux Wayland 下自动跳过穿透维持紧凑胶囊热区。
   */
  public applyOverlayHitTestResult(runtimeKey: string, opaque: boolean): boolean {
    const managed = this.instances.get(runtimeKey);
    if (!managed || managed.preset !== 'overlay' || managed.win.isDestroyed()) {
      return false;
    }
    if (this.waylandSession) {
      // Wayland 合成器普遍不支持向非焦点穿透窗转发 mousemove，永不进入穿透态以防卡死
      return false;
    }
    // 拖拽期间强制锁死穿透为 false，绝不中断拖拽手势
    if (this.dragController.isDragging(runtimeKey)) {
      if (managed.lastIgnoreMouseEvents !== false) {
        managed.lastIgnoreMouseEvents = false;
        managed.win.setIgnoreMouseEvents?.(false);
      }
      return true;
    }
    // 若全零掩码持续超过 5s，强制关闭穿透保留可右键逃生状态
    const effectiveOpaque = managed.allZeroFallbackActive ? true : Boolean(opaque);
    const shouldIgnore = !effectiveOpaque;
    if (managed.lastIgnoreMouseEvents === shouldIgnore) {
      return false;
    }
    managed.lastIgnoreMouseEvents = shouldIgnore;
    managed.win.setIgnoreMouseEvents?.(shouldIgnore, { forward: true });
    return true;
  }

  /**
   * 登记插件上报的 `HitBitmap`（`<= 64×64` = `512 B`），并在全零掩码持续 `> 5s` 时启用保底右键热区。
   */
  public updateOverlayHitBitmap(runtimeKey: string, payload: PluginWindowHitBitmapPayload): void {
    const managed = this.instances.get(runtimeKey);
    if (!managed || managed.preset !== 'overlay' || managed.win.isDestroyed()) {
      return;
    }
    const allZero = isAllZeroHitBitmap(payload);
    if (!allZero) {
      managed.allZeroBitmapSinceMs = null;
      managed.allZeroFallbackActive = false;
      if (managed.allZeroFallbackTimer) {
        clearTimeout(managed.allZeroFallbackTimer);
        managed.allZeroFallbackTimer = null;
      }
      return;
    }
    if (managed.allZeroBitmapSinceMs === null) {
      managed.allZeroBitmapSinceMs = this.now();
      managed.allZeroFallbackTimer = setTimeout(() => {
        managed.allZeroFallbackTimer = null;
        if (managed.win.isDestroyed() || managed.allZeroBitmapSinceMs === null) return;
        managed.allZeroFallbackActive = true;
        this.applyOverlayHitTestResult(managed.runtimeKey, true);
      }, ALL_ZERO_HIT_BITMAP_FALLBACK_MS);
    }
  }

  /** 查询指定 `overlay` 是否已触发全零掩码 5s 保底热区（供单测核验）。 */
  public isAllZeroFallbackActive(runtimeKey: string): boolean {
    return Boolean(this.instances.get(runtimeKey)?.allZeroFallbackActive);
  }

  /** 构造系统托盘所需的独立窗口与悬浮扩展总控快照（严格跳过原生内置窗口）。 */
  public getTraySnapshot(): PluginWindowsTraySnapshot {
    const connectedCount = this.getConnectedDeviceCount();
    const windows: PluginWindowTrayItem[] = [];
    let overlayCount = 0;
    for (const item of this.instances.values()) {
      if (item.windowKind !== 'plugin' || item.win.isDestroyed()) continue;
      if (item.preset === 'overlay') overlayCount += 1;
      const deviceMeta = this.resolveDeviceDisplayMeta(item.nodeId);
      windows.push({
        nodeId: item.nodeId,
        pluginId: item.pluginId,
        windowKey: item.windowKey,
        preset: item.preset,
        title: item.title,
        pluginDisplayName: item.pluginDisplayName,
        ...(deviceMeta.alias ? { deviceAlias: deviceMeta.alias } : {}),
        visible: item.visible,
      });
    }
    return {
      overlaysHidden: this.overlaysHidden,
      overlayCount,
      multiDevice: connectedCount > 1,
      windows,
    };
  }

  /** 构造指定独立窗口的原生安全逃生右键菜单模板（原生窗口仅含置顶/聚焦主窗/关闭三项，插件窗口含顶部最多 4 项自定义动作 + 宿主安全组）。 */
  public buildNativeContextMenuTemplate(managed: ManagedPluginWindow): MenuItemConstructorOptions[] {
    if (managed.windowKind === 'native') {
      return [
        {
          label: managed.alwaysOnTop
            ? tMain('nav:pluginWindowMenu.unpinWindow')
            : tMain('nav:pluginWindowMenu.pinWindow'),
          click: () => {
            this.applyAlwaysOnTop(managed, !managed.alwaysOnTop);
            this.pushContextToWindow(managed);
            this.schedulePersistWindowPlacement(managed);
          },
        },
        {
          label: tMain('nav:pluginWindowMenu.focusMainWindow'),
          click: () => {
            this.callbacks.focusMainWindow?.();
          },
        },
        {
          label: tMain('nav:pluginWindowMenu.closeWindow'),
          click: () => {
            this.destroyManagedWindow(managed, true);
          },
        },
      ];
    }

    const connectedCount = this.getConnectedDeviceCount();
    const deviceMeta = this.resolveDeviceDisplayMeta(managed.nodeId);
    const headerLabel =
      connectedCount > 1 && deviceMeta.alias
        ? tMain('nav:pluginWindowMenu.sourceHeaderWithDevice', {
            pluginName: managed.pluginDisplayName,
            deviceAlias: deviceMeta.alias,
          })
        : tMain('nav:pluginWindowMenu.sourceHeader', {
            pluginName: managed.pluginDisplayName,
          });

    const pluginItems: MenuItemConstructorOptions[] = managed.customMenuItems
      .slice(0, 4)
      .map((item) => ({
        label: item.label.slice(0, 64),
        enabled: !item.disabled,
        click: () => {
          if (!managed.win.isDestroyed() && !managed.win.webContents.isDestroyed()) {
            managed.win.webContents.send(IPC_PLUGIN_WINDOW.menuAction, {
              actionId: item.actionId,
            });
          }
        },
      }));

    const suppressed = this.placementStore.isAutoPopupSuppressed(managed.daemonId, managed.pluginId);
    const hostItems: MenuItemConstructorOptions[] = [
      { label: headerLabel, enabled: false },
      ...(managed.preset === 'panel'
        ? [
            {
              label: managed.alwaysOnTop
                ? tMain('nav:pluginWindowMenu.unpinWindow')
                : tMain('nav:pluginWindowMenu.pinWindow'),
              click: () => {
                this.applyAlwaysOnTop(managed, !managed.alwaysOnTop);
                this.pushContextToWindow(managed);
                this.emitListAndReportState(managed.nodeId, managed.pluginId, managed.workspaceRoot);
              },
            },
          ]
        : [
            {
              label: tMain('nav:pluginWindowMenu.hideAllOverlays'),
              click: () => {
                this.toggleAllOverlays({ hidden: true });
              },
            },
          ]),
      ...(managed.allowDockToRightSide
        ? [
            {
              label: tMain('nav:pluginWindowMenu.dockToRightSide'),
              click: () => {
                this.dockPluginWindow({
                  nodeId: managed.nodeId,
                  pluginId: managed.pluginId,
                  windowKey: managed.windowKey,
                });
              },
            },
          ]
        : []),
      {
        label: suppressed
          ? tMain('nav:pluginWindowMenu.allowAutoPopup')
          : tMain('nav:pluginWindowMenu.suppressAutoPopup'),
        click: () => {
          this.setAutoPopupSuppressed({
            nodeId: managed.nodeId,
            daemonId: managed.daemonId,
            pluginId: managed.pluginId,
            suppressed: !suppressed,
          });
        },
      },
      {
        label: tMain('nav:pluginWindowMenu.focusMainWindow'),
        click: () => {
          this.callbacks.focusMainWindow?.();
        },
      },
      { type: 'separator' },
      {
        label: tMain('nav:pluginWindowMenu.closeWindow'),
        click: () => {
          this.destroyManagedWindow(managed, true);
        },
      },
    ];

    return pluginItems.length > 0
      ? [...pluginItems, { type: 'separator' }, ...hostItems]
      : hostItems;
  }

  /** 外接显示器拔插或 DPI 变更时重投影全部存活独立窗口并重锁 `overlay` 逻辑宽高。 */
  public reprojectAllWindowsToDisplays(): void {
    const displays = this.getDisplays();
    const primary = this.getPrimaryDisplay(displays);
    for (const item of this.instances.values()) {
      if (item.win.isDestroyed()) continue;
      const current = item.win.getBounds();
      const clamped = clampBoundsToDisplays(
        current,
        displays,
        item.preset,
        primary,
        item.blueprint,
      );
      if (item.preset === 'overlay') {
        item.win.setPosition(Math.round(clamped.x), Math.round(clamped.y), false);
        item.win.setContentSize?.(item.lockedWidth, item.lockedHeight, false);
      } else {
        item.win.setBounds?.({
          x: Math.round(clamped.x),
          y: Math.round(clamped.y),
          width: Math.round(clamped.width),
          height: Math.round(clamped.height),
        });
        item.lockedWidth = Math.round(clamped.width);
        item.lockedHeight = Math.round(clamped.height);
      }
      this.schedulePersistWindowPlacement(item);
    }
  }

  /** 幂等销毁全部插件独立窗口、弹出卡、定时器与监听并同步落盘几何状态。 */
  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unbindScreenListeners();
    this.unregisterInternalIpcHandlers();
    this.dragController.dispose();
    this.pointerTracker.dispose();
    this.popoverController.dispose();

    for (const item of Array.from(this.instances.values())) {
      this.persistWindowPlacementNow(item);
      if (item.allZeroFallbackTimer) {
        clearTimeout(item.allZeroFallbackTimer);
        item.allZeroFallbackTimer = null;
      }
      if (!item.win.isDestroyed()) {
        try {
          item.win.destroy();
        } catch {
          // 忽略退出阶段窗口销毁异常
        }
      }
    }
    this.instances.clear();
    this.instancesByWebContentsId.clear();
    this.placementStore.dispose();
  }

  // ==============================
  // 私有窗口装配、配额、IPC 路由与定向回执
  // ==============================

  private checkOpenQuota(
    nodeId: string,
    pluginId: string,
    preset: PluginWindowPresetDto,
  ): string | null {
    let pluginTotal = 0;
    let pluginOverlays = 0;
    let globalPanels = 0;
    let globalOverlays = 0;

    for (const item of this.instances.values()) {
      if (item.windowKind !== 'plugin' || item.win.isDestroyed()) continue;
      if (item.preset === 'overlay') globalOverlays += 1;
      else globalPanels += 1;

      if (item.nodeId === nodeId && item.pluginId === pluginId) {
        pluginTotal += 1;
        if (item.preset === 'overlay') pluginOverlays += 1;
      }
    }

    if (pluginTotal >= MAX_WINDOWS_PER_PLUGIN) {
      return 'PLUGIN_WINDOW_QUOTA_EXCEEDED';
    }
    if (preset === 'overlay' && pluginOverlays >= MAX_OVERLAYS_PER_PLUGIN) {
      return 'PLUGIN_WINDOW_QUOTA_EXCEEDED';
    }
    if (preset === 'panel' && globalPanels >= MAX_GLOBAL_PANEL_WINDOWS) {
      return 'PLUGIN_WINDOW_QUOTA_EXCEEDED';
    }
    if (preset === 'overlay' && globalOverlays >= MAX_GLOBAL_OVERLAY_WINDOWS) {
      return 'PLUGIN_WINDOW_QUOTA_EXCEEDED';
    }
    return null;
  }

  private countSamePluginOverlaysAcrossOtherNodes(
    nodeId: string,
    pluginId: string,
    windowKey: string,
  ): number {
    let count = 0;
    for (const item of this.instances.values()) {
      if (item.windowKind !== 'plugin' || item.win.isDestroyed()) continue;
      if (
        item.preset === 'overlay' &&
        item.pluginId === pluginId &&
        item.windowKey === windowKey &&
        item.nodeId !== nodeId
      ) {
        count += 1;
      }
    }
    return count;
  }

  private showManagedWindow(managed: ManagedPluginWindow, userInitiated: boolean): void {
    if (managed.win.isDestroyed()) return;
    managed.visible = true;
    if (managed.preset === 'overlay' || !userInitiated) {
      // overlay 与非手势后台开窗强制走 showInactive()，绝不抢夺主工作台/编辑器焦点
      if (typeof managed.win.showInactive === 'function') {
        managed.win.showInactive();
      } else {
        managed.win.show?.();
      }
      return;
    }
    managed.win.show?.();
    managed.win.focus?.();
  }

  private applyAlwaysOnTop(managed: ManagedPluginWindow, alwaysOnTop: boolean): void {
    managed.alwaysOnTop = managed.preset === 'overlay' ? true : Boolean(alwaysOnTop);
    if (managed.win.isDestroyed()) return;
    // 严格锁定置顶上限为 'floating'，恒低于 Computer Use 'screen-saver'
    if (managed.alwaysOnTop) {
      managed.win.setAlwaysOnTop?.(true, 'floating');
    } else {
      managed.win.setAlwaysOnTop?.(false);
    }
  }

  private syncContentProtection(managed: ManagedPluginWindow): void {
    if (managed.win.isDestroyed()) return;
    const protect =
      managed.contentProtectionByPlugin || (managed.preset === 'overlay' && this.computerUseActive);
    managed.win.setContentProtection?.(protect);
  }

  private resizeManagedWindow(
    managed: ManagedPluginWindow,
    rawWidth: number,
    rawHeight: number,
  ): void {
    if (managed.win.isDestroyed()) return;
    const displays = this.getDisplays();
    const primary = this.getPrimaryDisplay(displays);
    const display = pickBestDisplayForRect(managed.win.getBounds(), displays, primary);
    const clamped = clampPluginWindowSize(
      managed.preset,
      rawWidth,
      rawHeight,
      display.workArea,
      managed.blueprint,
    );
    managed.lockedWidth = clamped.width;
    managed.lockedHeight = clamped.height;
    managed.win.setContentSize?.(clamped.width, clamped.height, false);
    this.schedulePersistWindowPlacement(managed);
  }

  private attachWindowLifecycleListeners(managed: ManagedPluginWindow): void {
    const { win } = managed;
    win.webContents?.setWindowOpenHandler?.(() => ({ action: 'deny' }));
    win.webContents?.on?.('will-navigate', (event, targetUrl) => {
      if (!this.isAllowedWindowNavigationUrl(targetUrl)) {
        event.preventDefault();
      }
    });

    // 三端保障 ⌘W / Ctrl+W 仅关闭当前聚焦 plugin-panel 子窗而不误关主工作台
    if (managed.preset === 'panel') {
      win.webContents?.on?.('before-input-event', (event, input) => {
        if (isCloseWindowShortcut(input, this.platform)) {
          event.preventDefault();
          this.destroyManagedWindow(managed, true);
        }
      });
    }

    win.webContents?.once?.('did-finish-load', () => {
      managed.ready = true;
      this.pushContextToWindow(managed);
    });

    win.on('focus', () => {
      managed.focused = true;
      this.pushContextToWindow(managed);
      if (managed.windowKind === 'plugin') {
        void this.reportWindowStateToDaemon(managed.nodeId, managed.pluginId, managed.workspaceRoot);
      }
    });
    win.on('blur', () => {
      managed.focused = false;
      this.pushContextToWindow(managed);
      if (managed.windowKind === 'plugin') {
        void this.reportWindowStateToDaemon(managed.nodeId, managed.pluginId, managed.workspaceRoot);
      }
    });
    win.on('move', () => {
      if (!this.dragController.isDragging(managed.runtimeKey)) {
        this.schedulePersistWindowPlacement(managed);
      }
    });
    win.on('resize', () => {
      if (win.isDestroyed()) return;
      const bounds = win.getBounds();
      managed.lockedWidth = Math.round(bounds.width);
      managed.lockedHeight = Math.round(bounds.height);
      this.schedulePersistWindowPlacement(managed);
      if (managed.windowKind === 'plugin') {
        this.emitListAndReportState(managed.nodeId, managed.pluginId, managed.workspaceRoot);
      }
    });
    win.on('closed', () => {
      this.cleanupAfterWindowClosed(managed);
    });
  }

  private destroyManagedWindow(managed: ManagedPluginWindow, persistFirst: boolean): void {
    if (persistFirst) {
      this.persistWindowPlacementNow(managed);
    }
    this.cleanupAfterWindowClosed(managed);
    if (!managed.win.isDestroyed()) {
      try {
        managed.win.destroy();
      } catch {
        // 忽略重复销毁异常
      }
    }
  }

  private cleanupAfterWindowClosed(managed: ManagedPluginWindow): void {
    const existed = this.instances.delete(managed.runtimeKey);
    if (managed.webContentsId !== null) {
      this.instancesByWebContentsId.delete(managed.webContentsId);
    }
    this.dragController.cancelDrag(managed.runtimeKey);
    this.pointerTracker.unsubscribe(managed.runtimeKey);
    this.popoverController.hide(managed.runtimeKey);
    if (managed.allZeroFallbackTimer) {
      clearTimeout(managed.allZeroFallbackTimer);
      managed.allZeroFallbackTimer = null;
    }
    if (existed && managed.windowKind === 'plugin') {
      this.emitListAndReportState(managed.nodeId, managed.pluginId, managed.workspaceRoot);
    }
  }

  private schedulePersistWindowPlacement(managed: ManagedPluginWindow): void {
    if (managed.win.isDestroyed()) return;
    const bounds = managed.win.getBounds();
    const displays = this.getDisplays();
    const primary = this.getPrimaryDisplay(displays);
    const display = pickBestDisplayForRect(bounds, displays, primary);
    const normalized = computeNormalizedPlacement(bounds, display, {
      alwaysOnTop: managed.alwaysOnTop,
      dockedEdge: managed.dockedEdge,
    });
    if (managed.windowKind === 'native' && managed.rawPlacementKey) {
      this.placementStore.scheduleSavePlacementByRawKey(managed.rawPlacementKey, normalized);
      return;
    }
    this.placementStore.scheduleSavePlacement(
      managed.daemonId,
      managed.pluginId,
      managed.windowKey,
      normalized,
    );
  }

  private persistWindowPlacementNow(managed: ManagedPluginWindow): void {
    this.schedulePersistWindowPlacement(managed);
    this.placementStore.flushPendingSaves();
  }

  private loadPluginWindowPage(win: BrowserWindow, query: Record<string, string>): void {
    if (this.devRendererUrl) {
      try {
        const target = new URL('/plugin-window.html', this.devRendererUrl);
        for (const [k, v] of Object.entries(query)) {
          target.searchParams.set(k, v);
        }
        void win.loadURL(target.toString());
        return;
      } catch {
        // 畸形开发地址回退本地文件加载
      }
    }
    void win.loadFile(this.rendererHtmlPath, { query });
  }

  private isAllowedWindowNavigationUrl(rawUrl: string): boolean {
    if (!rawUrl) return false;
    if (this.devRendererUrl) {
      try {
        const expected = new URL('/plugin-window.html', this.devRendererUrl);
        const target = new URL(rawUrl);
        return target.origin === expected.origin && target.pathname === expected.pathname;
      } catch {
        return false;
      }
    }
    return rawUrl.startsWith('file://') && rawUrl.includes('plugin-window.html');
  }

  private buildBootstrapPayload(managed: ManagedPluginWindow): PluginWindowBootstrapPayload {
    const prefs = this.store.loadPreferences();
    const palette: ColorPalette = isColorPalette(prefs.colorPalette)
      ? prefs.colorPalette
      : DEFAULT_COLOR_PALETTE;
    const theme: 'light' | 'dark' =
      prefs.theme === 'light'
        ? 'light'
        : prefs.theme === 'dark'
          ? 'dark'
          : nativeTheme?.shouldUseDarkColors
            ? 'dark'
            : 'light';
    const motionMode: 'full' | 'reduced' | 'off' =
      prefs.motionMode === 'reduced' || prefs.motionMode === 'off' ? prefs.motionMode : 'full';
    const reducedMotion = motionMode !== 'full';
    const effectiveNodeId =
      managed.windowKind === 'native' ? (managed.targetNodeId || managed.nodeId) : managed.nodeId;
    const deviceMeta = this.resolveDeviceDisplayMeta(effectiveNodeId);
    const pointerVectorGranted =
      managed.windowKind === 'plugin' &&
      managed.grantedPermissions.some((p) => p.trim().toLowerCase() === 'window:pointer_vector');
    const powerState: 'ac' | 'battery' | 'locked' | 'hidden' = this.screenLocked
      ? 'locked'
      : !managed.visible
        ? 'hidden'
        : 'ac';

    return {
      windowId: managed.id,
      role: 'window',
      windowKind: managed.windowKind,
      ...(managed.nativeViewId ? { nativeViewId: managed.nativeViewId } : {}),
      ...(managed.windowKind === 'native' ? { targetNodeId: effectiveNodeId } : {}),
      nodeId: effectiveNodeId,
      daemonId: managed.windowKind === 'native' ? this.resolveDaemonId(effectiveNodeId) : managed.daemonId,
      pluginId: managed.pluginId,
      pluginDisplayName:
        managed.windowKind === 'native' ? tMain('nav:menu.taskManager') : managed.pluginDisplayName,
      pluginIcon: managed.pluginIcon,
      windowKey: managed.windowKey,
      preset: managed.preset,
      uiMode: managed.uiMode,
      chromeMode: managed.chromeMode,
      title: managed.windowKind === 'native' ? tMain('nav:menu.taskManager') : managed.title,
      viewId: managed.viewId,
      entry: managed.entry,
      iframeUrl: managed.iframeUrl,
      expectedOrigin: managed.expectedOrigin,
      workspaceRoot: managed.workspaceRoot,
      sessionId: managed.sessionId,
      ...(managed.initialState !== undefined ? { initialState: managed.initialState } : {}),
      deviceAlias: deviceMeta.alias,
      ...(deviceMeta.colorToken ? { deviceColorToken: deviceMeta.colorToken } : {}),
      connectedDeviceCount: this.getConnectedDeviceCount(),
      palette,
      theme,
      motionMode,
      reducedMotion,
      powerState,
      focused: managed.focused,
      alwaysOnTop: managed.alwaysOnTop,
      resizable: managed.resizable,
      allowDockToRightSide: managed.windowKind === 'plugin' && managed.allowDockToRightSide,
      autoOpenedNotice: managed.windowKind === 'plugin' && managed.autoOpenedNotice,
      autoPopupSuppressed:
        managed.windowKind === 'plugin' &&
        this.placementStore.isAutoPopupSuppressed(managed.daemonId, managed.pluginId),
      locale: getMainLocale(),
      capabilities: {
        independentOsWindow: true,
        pixelClickThrough:
          managed.windowKind === 'plugin' && managed.preset === 'overlay' && !this.waylandSession,
        pointerVectorGranted,
      },
      ...(managed.summary ? { summary: managed.summary } : {}),
      viewRefreshSeq: managed.viewRefreshSeq,
    };
  }

  private pushContextToWindow(managed: ManagedPluginWindow): void {
    if (!managed.ready || managed.win.isDestroyed() || managed.win.webContents.isDestroyed()) {
      return;
    }
    managed.win.webContents.send(IPC_PLUGIN_WINDOW.context, this.buildBootstrapPayload(managed));
  }

  private toInstanceDto(managed: ManagedPluginWindow): PluginOpenWindowInstanceDto {
    const bounds = managed.win.isDestroyed()
      ? { width: managed.lockedWidth, height: managed.lockedHeight }
      : managed.win.getBounds();
    const deviceMeta = this.resolveDeviceDisplayMeta(managed.nodeId);
    return {
      nodeId: managed.nodeId,
      daemonId: managed.daemonId,
      pluginId: managed.pluginId,
      pluginDisplayName: managed.pluginDisplayName,
      ...(deviceMeta.alias ? { deviceAlias: deviceMeta.alias } : {}),
      ...(deviceMeta.colorToken ? { deviceColorToken: deviceMeta.colorToken } : {}),
      windowKey: managed.windowKey,
      preset: managed.preset,
      title: managed.title,
      visible: managed.visible,
      focused: managed.focused,
      alwaysOnTop: managed.alwaysOnTop,
      logicalWidth: Math.round(bounds.width),
      logicalHeight: Math.round(bounds.height),
      dockedEdge: managed.dockedEdge,
      allowDockToRightSide: managed.allowDockToRightSide,
    };
  }

  private emitListAndReportState(nodeId: string, pluginId: string, workspaceRoot: string): void {
    this.emitListChanged();
    void this.reportWindowStateToDaemon(nodeId, pluginId, workspaceRoot);
  }

  private emitListChanged(): void {
    const snap = this.listWindows();
    this.callbacks.onListChanged?.(snap);
  }

  private async reportWindowStateToDaemon(
    nodeId: string,
    pluginId: string,
    workspaceRoot: string,
  ): Promise<void> {
    if (!pluginId || pluginId.startsWith('native::')) return;
    const windows: PluginOpenWindowInstanceDto[] = [];
    for (const item of this.instances.values()) {
      if (item.windowKind !== 'plugin' || item.win.isDestroyed()) continue;
      if (item.nodeId === nodeId && item.pluginId === pluginId) {
        windows.push(this.toInstanceDto(item));
      }
    }
    try {
      const rootBridge = this.connectionManager.getBridge();
      const targetBridge = nodeId ? rootBridge.forNode(nodeId) : rootBridge;
      if (typeof targetBridge.reportPluginWindowState !== 'function') return;
      const clientId = this.store.loadPreferences().clientId;
      await targetBridge.reportPluginWindowState({
        clientId,
        pluginId,
        workspaceRoot,
        windows,
      });
    } catch {
      // 断连或旧版 Daemon 静默容忍，不阻塞窗口状态流转
    }
  }

  // ==============================
  // 私有独立窗口微通道 IPC 注册与处理
  // ==============================

  private readonly handleReadyInvoke = (
    event: IpcMainInvokeEvent,
  ): PluginWindowBootstrapPayload | null => {
    const managed = this.instancesByWebContentsId.get(event.sender.id);
    if (!managed) return null;
    managed.ready = true;
    return this.buildBootstrapPayload(managed);
  };

  private readonly handleActionInvoke = async (
    event: IpcMainInvokeEvent,
    rawReq: { readonly kind?: string; readonly payload?: unknown },
  ): Promise<unknown> => {
    const owner = this.resolveOwnerBySenderId(event.sender.id);
    if (!owner) return null;

    const kind = typeof rawReq?.kind === 'string' ? rawReq.kind : '';
    const payload = (rawReq?.payload ?? {}) as Record<string, unknown>;

    // 原生内置面板窗口严格仅放行 4 项宿主基础控制（零插件动作、零收拢右侧栏、零自动弹窗抑制）
    if (owner.windowKind === 'native') {
      switch (kind) {
        case 'togglePin': {
          this.applyAlwaysOnTop(owner, !owner.alwaysOnTop);
          this.pushContextToWindow(owner);
          this.schedulePersistWindowPlacement(owner);
          return { ok: true, alwaysOnTop: owner.alwaysOnTop };
        }
        case 'close': {
          this.destroyManagedWindow(owner, true);
          return { ok: true, closedCount: 1 };
        }
        case 'focusMainWindow': {
          this.callbacks.focusMainWindow?.();
          return undefined;
        }
        case 'showContextMenu': {
          if (typeof Menu?.buildFromTemplate === 'function' && !owner.win.isDestroyed()) {
            const template = this.buildNativeContextMenuTemplate(owner);
            const menu = Menu.buildFromTemplate(template);
            menu.popup({ window: owner.win });
          }
          return undefined;
        }
        default:
          throw new Error(`PERMISSION_DENIED: Native panel does not allow action "${kind}"`);
      }
    }

    switch (kind) {
      case 'open': {
        const requestedEntry = typeof payload.entry === 'string' && payload.entry.trim() ? payload.entry.trim() : undefined;
        return this.openWindow({
          nodeId: owner.nodeId,
          daemonId: owner.daemonId,
          pluginId: owner.pluginId,
          pluginDisplayName: owner.pluginDisplayName,
          pluginIcon: owner.pluginIcon,
          workspaceRoot: owner.workspaceRoot,
          sessionId: owner.sessionId,
          windowKey: String(payload.windowKey ?? ''),
          blueprintKey: typeof payload.blueprintKey === 'string' ? payload.blueprintKey : undefined,
          ...(payload.preset === 'overlay' || payload.preset === 'panel' ? { preset: payload.preset } : {}),
          title: typeof payload.title === 'string' ? payload.title : undefined,
          viewId: typeof payload.viewId === 'string' ? payload.viewId : undefined,
          ...(requestedEntry ? { entry: requestedEntry, uiMode: 'html' as const } : {}),
          initialState:
            payload.initialState && typeof payload.initialState === 'object'
              ? (payload.initialState as Record<string, unknown>)
              : undefined,
          width: typeof payload.width === 'number' ? payload.width : undefined,
          height: typeof payload.height === 'number' ? payload.height : undefined,
          alwaysOnTop: typeof payload.alwaysOnTop === 'boolean' ? payload.alwaysOnTop : undefined,
          resizable: typeof payload.resizable === 'boolean' ? payload.resizable : undefined,
          userInitiated: true,
          grantedPermissions: owner.grantedPermissions,
        });
      }
      case 'update': {
        const targetKey =
          typeof payload.windowKey === 'string' && payload.windowKey.trim()
            ? payload.windowKey.trim()
            : owner.windowKey;
        return this.updateWindow({
          nodeId: owner.nodeId,
          pluginId: owner.pluginId,
          windowKey: targetKey,
          title: typeof payload.title === 'string' ? payload.title : undefined,
          width: typeof payload.width === 'number' ? payload.width : undefined,
          height: typeof payload.height === 'number' ? payload.height : undefined,
          alwaysOnTop: typeof payload.alwaysOnTop === 'boolean' ? payload.alwaysOnTop : undefined,
          visible: typeof payload.visible === 'boolean' ? payload.visible : undefined,
          contentProtection:
            typeof payload.contentProtection === 'boolean' ? payload.contentProtection : undefined,
          summary: (payload.summary as PluginWindowSummaryDto | null | undefined) ?? undefined,
        });
      }
      case 'close': {
        const targetKey =
          typeof payload.windowKey === 'string' && payload.windowKey.trim()
            ? payload.windowKey.trim()
            : owner.windowKey;
        return this.closeWindow({
          nodeId: owner.nodeId,
          pluginId: owner.pluginId,
          windowKey: targetKey,
        });
      }
      case 'list': {
        return this.listWindows({ nodeId: owner.nodeId, pluginId: owner.pluginId }).windows;
      }
      case 'dock': {
        return this.dockPluginWindow({
          nodeId: owner.nodeId,
          pluginId: owner.pluginId,
          windowKey: owner.windowKey,
        });
      }
      case 'togglePin': {
        if (owner.preset === 'panel') {
          this.applyAlwaysOnTop(owner, !owner.alwaysOnTop);
          this.pushContextToWindow(owner);
          this.emitListAndReportState(owner.nodeId, owner.pluginId, owner.workspaceRoot);
        }
        return { ok: true, alwaysOnTop: owner.alwaysOnTop };
      }
      case 'suppressAutoPopup': {
        return this.setAutoPopupSuppressed({
          nodeId: owner.nodeId,
          daemonId: owner.daemonId,
          pluginId: owner.pluginId,
          suppressed: true,
        });
      }
      case 'focusMainWindow': {
        this.callbacks.focusMainWindow?.();
        return undefined;
      }
      case 'setInteractiveRegions': {
        const regions = Array.isArray(payload.regions)
          ? (payload.regions as PluginWindowInteractiveRegionDto[])
          : [];
        owner.interactiveRegions = regions;
        return undefined;
      }
      case 'setHitBitmap': {
        this.updateOverlayHitBitmap(
          owner.runtimeKey,
          payload as unknown as PluginWindowHitBitmapPayload,
        );
        return undefined;
      }
      case 'openPopover': {
        if (owner.preset !== 'overlay' || owner.win.isDestroyed()) {
          return { ok: false };
        }
        const popoverPayload = payload as unknown as PluginWindowOpenPopoverPayload;
        if (!popoverPayload?.document) {
          return { ok: false };
        }
        const anchorBounds = owner.win.getBounds();
        const displays = this.getDisplays();
        const primary = this.getPrimaryDisplay(displays);
        const display = pickBestDisplayForRect(anchorBounds, displays, primary);
        const bootstrap = this.buildBootstrapPayload(owner);
        this.popoverController.show({
          ownerKey: owner.runtimeKey,
          anchorBounds,
          workArea: display.workArea,
          popoverConfig: owner.blueprint?.popover,
          preferredPlacement: (popoverPayload.preferredPlacement ?? 'auto') as PopoverPreferredPlacement,
          payload: {
            nodeId: owner.nodeId,
            pluginId: owner.pluginId,
            pluginDisplayName: owner.pluginDisplayName,
            windowKey: owner.windowKey,
            workspaceRoot: owner.workspaceRoot,
            sessionId: owner.sessionId,
            document: popoverPayload.document,
            palette: bootstrap.palette,
            theme: bootstrap.theme,
            motionMode: bootstrap.motionMode,
            reducedMotion: bootstrap.reducedMotion,
            locale: bootstrap.locale,
          },
        });
        return { ok: true };
      }
      case 'closePopover': {
        this.popoverController.hide(owner.runtimeKey);
        return undefined;
      }
      case 'setContextMenuItems': {
        const items = Array.isArray(payload.items) ? payload.items : [];
        owner.customMenuItems = items
          .filter(
            (item): item is PluginWindowContextMenuItemDto =>
              Boolean(item) &&
              typeof item === 'object' &&
              typeof (item as PluginWindowContextMenuItemDto).actionId === 'string' &&
              typeof (item as PluginWindowContextMenuItemDto).label === 'string',
          )
          .slice(0, 4)
          .map((item) => ({
            actionId: item.actionId.trim().slice(0, 64),
            label: item.label.trim().slice(0, 64),
            disabled: Boolean(item.disabled),
          }))
          .filter((item) => Boolean(item.actionId) && Boolean(item.label));
        return undefined;
      }
      case 'showContextMenu': {
        this.dragController.endDrag(owner.runtimeKey);
        if (typeof Menu?.buildFromTemplate === 'function' && !owner.win.isDestroyed()) {
          const template = this.buildNativeContextMenuTemplate(owner);
          const menu = Menu.buildFromTemplate(template);
          menu.popup({ window: owner.win });
        }
        return undefined;
      }
      case 'subscribePointerVector': {
        const enabled = Boolean(payload.enabled);
        const granted = owner.grantedPermissions.some(
          (p) => p.trim().toLowerCase() === 'window:pointer_vector',
        );
        if (!enabled || !granted || owner.preset !== 'overlay') {
          owner.pointerVectorSubscribed = false;
          this.pointerTracker.unsubscribe(owner.runtimeKey);
          return { granted };
        }
        owner.pointerVectorSubscribed = true;
        this.pointerTracker.subscribe(
          {
            key: owner.runtimeKey,
            getBounds: () => (owner.win.isDestroyed() ? null : owner.win.getBounds()),
            isVisible: () => owner.visible && !owner.win.isDestroyed(),
            onVector: (vec) => {
              if (!owner.win.isDestroyed() && !owner.win.webContents.isDestroyed()) {
                owner.win.webContents.send(IPC_PLUGIN_WINDOW.pointerVector, vec);
              }
            },
          },
          true,
        );
        return { granted: true };
      }
      case 'getView': {
        const bridge = this.connectionManager.getBridge().forNode(owner.nodeId);
        const req = payload as Partial<GetPluginViewInput>;
        return bridge.getPluginView({
          ...req,
          pluginId: owner.pluginId,
          workspaceRoot: req.workspaceRoot ?? owner.workspaceRoot,
          sessionId: req.sessionId ?? owner.sessionId,
          viewId: req.viewId ?? owner.viewId,
        });
      }
      case 'invokeAction': {
        const bridge = this.connectionManager.getBridge().forNode(owner.nodeId);
        const req = payload as Partial<InvokePluginActionInput>;
        const res = await bridge.invokePluginAction({
          ...req,
          pluginId: owner.pluginId,
          workspaceRoot: req.workspaceRoot ?? owner.workspaceRoot,
          sessionId: req.sessionId ?? owner.sessionId,
          viewId: req.viewId ?? owner.viewId,
          actionId: String(req.actionId ?? ''),
        });
        if (res?.ok) {
          owner.viewRefreshSeq += 1;
          this.pushContextToWindow(owner);
        }
        return res;
      }
      case 'queryData': {
        const bridge = this.connectionManager.getBridge().forNode(owner.nodeId);
        const req = payload as Partial<QueryPluginDataInput>;
        return bridge.queryPluginData({
          ...req,
          pluginId: owner.pluginId,
          workspaceRoot: req.workspaceRoot ?? owner.workspaceRoot,
          sessionId: req.sessionId ?? owner.sessionId,
          dataKey: String(req.dataKey ?? ''),
        });
      }
      case 'uiNavigate': {
        this.callbacks.onUiNavigate?.({
          nodeId: owner.nodeId,
          pluginId: owner.pluginId,
          workspaceRoot: owner.workspaceRoot,
          target: payload as unknown as PluginUiNavigateTargetDto,
        });
        this.callbacks.focusMainWindow?.();
        return undefined;
      }
      case 'composeQuote': {
        const text = typeof payload.text === 'string' ? payload.text : '';
        if (text) {
          this.callbacks.onComposeQuote?.({
            nodeId: owner.nodeId,
            pluginId: owner.pluginId,
            text,
          });
          this.callbacks.focusMainWindow?.();
        }
        return undefined;
      }
      default:
        return null;
    }
  };

  private readonly handleHitTestEvent = (
    event: IpcMainEvent,
    payload: { readonly opaque?: boolean },
  ): void => {
    const owner = this.instancesByWebContentsId.get(event.sender.id);
    if (!owner || owner.windowKind !== 'plugin') return;
    this.applyOverlayHitTestResult(owner.runtimeKey, Boolean(payload?.opaque));
  };

  private readonly handleDragEvent = (
    event: IpcMainEvent,
    payload: { readonly phase?: string },
  ): void => {
    const owner = this.instancesByWebContentsId.get(event.sender.id);
    if (!owner || owner.windowKind !== 'plugin' || owner.win.isDestroyed()) return;
    if (payload?.phase === 'begin') {
      this.popoverController.hide(owner.runtimeKey);
      if (owner.preset === 'overlay') {
        owner.lastIgnoreMouseEvents = false;
        owner.win.setIgnoreMouseEvents?.(false);
      }
      this.dragController.startDrag(owner.runtimeKey, {
        win: owner.win,
        preset: owner.preset,
        snapToEdge: owner.preset === 'overlay' && Boolean(owner.blueprint?.snapToEdge),
        movementHeartbeatTimeoutMs: 450,
        onDragState: (dragState) => {
          if (!owner.win.isDestroyed() && !owner.win.webContents.isDestroyed()) {
            owner.win.webContents.send(IPC_PLUGIN_WINDOW.dragState, dragState);
          }
        },
        onDragFinished: ({ bounds, display, dockedEdge }) => {
          owner.dockedEdge = dockedEdge;
          const normalized = computeNormalizedPlacement(bounds, display, {
            alwaysOnTop: owner.alwaysOnTop,
            dockedEdge,
          });
          this.placementStore.scheduleSavePlacement(
            owner.daemonId,
            owner.pluginId,
            owner.windowKey,
            normalized,
          );
          this.emitListAndReportState(owner.nodeId, owner.pluginId, owner.workspaceRoot);
        },
      });
    } else if (payload?.phase === 'heartbeat') {
      this.dragController.heartbeatDrag(owner.runtimeKey);
    } else if (payload?.phase === 'end') {
      this.dragController.endDrag(owner.runtimeKey);
    }
  };

  private findNativeManagedByWindow(win: BrowserWindow | null | undefined): ManagedPluginWindow | null {
    if (!win) return null;
    const wcId = typeof win.webContents?.id === 'number' ? win.webContents.id : null;
    if (wcId !== null) {
      const byWc = this.instancesByWebContentsId.get(wcId);
      if (byWc && byWc.windowKind === 'native') {
        return byWc;
      }
    }
    for (const item of this.instances.values()) {
      if (item.windowKind === 'native' && item.win === win) {
        return item;
      }
    }
    return null;
  }

  private resolveOwnerBySenderId(webContentsId: number): ManagedPluginWindow | null {
    const direct = this.instancesByWebContentsId.get(webContentsId);
    if (direct) return direct;
    if (this.popoverController.ownsWebContentsId(webContentsId)) {
      const ownerKey = this.popoverController.getOwnerKey();
      return ownerKey ? (this.instances.get(ownerKey) ?? null) : null;
    }
    return null;
  }

  private registerInternalIpcHandlers(): void {
    if (this.ipcRegistered || typeof ipcMain?.handle !== 'function') return;
    this.ipcRegistered = true;
    ipcMain.handle(IPC_PLUGIN_WINDOW.ready, this.handleReadyInvoke);
    ipcMain.handle(IPC_PLUGIN_WINDOW.action, this.handleActionInvoke);
    ipcMain.on(IPC_PLUGIN_WINDOW.hitTest, this.handleHitTestEvent);
    ipcMain.on(IPC_PLUGIN_WINDOW.dragEvent, this.handleDragEvent);
  }

  private unregisterInternalIpcHandlers(): void {
    if (!this.ipcRegistered) return;
    this.ipcRegistered = false;
    ipcMain?.removeHandler?.(IPC_PLUGIN_WINDOW.ready);
    ipcMain?.removeHandler?.(IPC_PLUGIN_WINDOW.action);
    ipcMain?.removeListener?.(IPC_PLUGIN_WINDOW.hitTest, this.handleHitTestEvent);
    ipcMain?.removeListener?.(IPC_PLUGIN_WINDOW.dragEvent, this.handleDragEvent);
  }

  private bindScreenListeners(): void {
    if (this.screenListenersBound) return;
    this.screenListenersBound = true;
    this.screenApi.on?.('display-removed', this.boundDisplayRemoved);
    this.screenApi.on?.('display-metrics-changed', this.boundDisplayMetricsChanged);
  }

  private unbindScreenListeners(): void {
    if (!this.screenListenersBound) return;
    this.screenListenersBound = false;
    if (typeof this.screenApi.off === 'function') {
      this.screenApi.off('display-removed', this.boundDisplayRemoved);
      this.screenApi.off('display-metrics-changed', this.boundDisplayMetricsChanged);
    } else if (typeof this.screenApi.removeListener === 'function') {
      this.screenApi.removeListener('display-removed', this.boundDisplayRemoved);
      this.screenApi.removeListener('display-metrics-changed', this.boundDisplayMetricsChanged);
    }
  }

  private resolveNodeId(rawNodeId?: string): string {
    const trimmed = rawNodeId?.trim();
    if (trimmed) return trimmed;
    const focused =
      typeof this.connectionManager.getFocusedNodeId === 'function'
        ? this.connectionManager.getFocusedNodeId()
        : null;
    if (focused) return focused;
    return this.connectionManager.getState?.()?.handshake?.daemonId?.trim() || 'local';
  }

  private resolveDaemonId(nodeId: string, rawDaemonId?: string): string {
    if (rawDaemonId?.trim()) return rawDaemonId.trim();
    return resolveDaemonIdForNode(this.connectionManager, nodeId) || nodeId || 'local';
  }

  private resolveDeviceDisplayMeta(nodeId: string): {
    readonly alias: string;
    readonly colorToken?: DeviceColorId;
  } {
    if (typeof this.connectionManager.listDevices !== 'function') {
      return { alias: '' };
    }
    const dev = this.connectionManager
      .listDevices()
      .find((d) => d.deviceId === nodeId || d.daemonId === nodeId);
    if (!dev) return { alias: '' };
    return {
      alias: (dev.alias || dev.hostname || '').trim(),
      ...(dev.colorToken ? { colorToken: dev.colorToken } : {}),
    };
  }

  private getConnectedDeviceCount(): number {
    if (typeof this.connectionManager.getDevicesState === 'function') {
      return this.connectionManager.getDevicesState().activeDeviceIds.length;
    }
    return 1;
  }

  private resolvePanelBackgroundColor(): string {
    try {
      const prefs = this.store.loadPreferences();
      const palette: ColorPalette = isColorPalette(prefs.colorPalette)
        ? prefs.colorPalette
        : DEFAULT_COLOR_PALETTE;
      const theme =
        prefs.theme === 'light'
          ? 'light'
          : prefs.theme === 'dark'
            ? 'dark'
            : nativeTheme?.shouldUseDarkColors
              ? 'dark'
              : 'light';
      return INITIAL_PANEL_BACKGROUNDS[palette][theme];
    } catch {
      return INITIAL_PANEL_BACKGROUNDS[DEFAULT_COLOR_PALETTE].dark;
    }
  }

  private getDisplays(): readonly DisplayLike[] {
    try {
      const list = this.screenApi.getAllDisplays();
      if (Array.isArray(list) && list.length > 0) return list;
    } catch {
      // 无头环境回退默认主屏
    }
    return [{ id: 'primary', workArea: { x: 0, y: 0, width: 1440, height: 900 }, scaleFactor: 1 }];
  }

  private getPrimaryDisplay(displays: readonly DisplayLike[]): DisplayLike {
    try {
      const primary = this.screenApi.getPrimaryDisplay();
      if (primary) return primary;
    } catch {
      // 回退首个显示器
    }
    return displays[0]!;
  }
}
