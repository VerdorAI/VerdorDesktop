/**
 * `[Main]` 主窗口内嵌原生浏览器（`WebContentsView`）视图池、视口裁切与生命周期管理器。
 *
 * @remarks
 * 对应设计与防回归基线见 `design/0013`、`design/0061`、`design/0063`、`design/0089`、`spec/0004` 与 `incidents/0018`：
 * 隐藏普通标签页后恢复后台节流并按 60s 巡检 / 10 分钟空闲阈值回收，回收时同步派发
 * `browserSurfaceDisposed` 并配合 `revealSurface` / `setOccluded(false)` 的 `{ surfaceMissing: true }`
 * 双保险防止切回永久白屏。
 */

import {
  BaseWindow,
  nativeImage,
  session,
  shell,
  WebContentsView,
  type BrowserWindow,
  type WebContentsViewConstructorOptions,
} from 'electron';
import contextMenu from 'electron-context-menu';
import { tMain } from '../i18n';
import {
  VALID_BROWSER_SURFACE_KEY_RE,
  formatSessionBrowserSurfaceKey,
  parseBrowserSurfaceKey,
  toSafeBrowserSessionKey,
  type BrowserConsoleIssue,
  type BrowserNavigationState,
  type BrowserOccludedOptions,
  type BrowserOccludedResult,
  type BrowserOpenLinkInTabEvent,
  type BrowserSurfaceDisposedEvent,
  type BrowserSurfaceKey,
  type BrowserViewportBounds,
  type DaemonBrowserCookieEntry,
} from '../../shared/types/browser';
import {
  NativeDofOverlayManager,
  captureWithoutEmbeddedDof,
  type InwardDofOverlayMode,
} from './dof-overlay-injector';
import type { ProxyManager } from '../network/proxy-manager';

// ==============================
// 导出宿主依赖与浏览器管理器
// ==============================

/** [Main] 承载后台受控/离屏物化 `WebContentsView` 的不可见透明宿主窗口最小契约（Wave 0 实机方案）。 */
export interface OffscreenSurfaceHost {
  isDestroyed(): boolean;
  destroy(): void;
  setIgnoreMouseEvents?(ignore: boolean): void;
  readonly contentView: {
    addChildView(view: WebContentsView): void;
    removeChildView(view: WebContentsView): void;
  };
}

/** [Main] 原生视图、系统外链和上下文菜单的可替换宿主边界。 */
export interface BrowserSurfaceHost {
  createView(options: WebContentsViewConstructorOptions): WebContentsView;
  openExternal: typeof shell.openExternal;
  installContextMenu: typeof contextMenu;
  /** 可选离屏合成宿主窗口构造器；省略时在 Electron 运行时懒创建不可聚焦透明 `BaseWindow`。 */
  createOffscreenHost?: () => OffscreenSurfaceHost | null;
}

/** [Main] `ensureIsolatedSurface` 的可选物化模式参数。 */
export interface EnsureIsolatedSurfaceOptions {
  /**
   * 为 `true` 时直接挂入离屏宿主 `BaseWindow` 并标记为遮挡隐藏态，
   * 绝不挂载至主窗口 `contentView` 也绝不激活透明景深光幕（`design/0063`）。
   */
  readonly hiddenOffscreen?: boolean;
}

/** [Main] 当前存活原生浏览器表面的只读元数据快照（供自动化控制器列举与免交接控制）。 */
export interface LiveBrowserSurfaceInfo {
  readonly paneKey: BrowserSurfaceKey;
  readonly url: string;
  readonly title: string;
  readonly faviconUrl?: string;
  readonly ownerSessionId?: string;
  readonly ownerSessionSafeKey: string | null;
  readonly isolatedSessionId?: string;
}

/** [Main] 触发原生浏览器表面销毁的原因分类（便于主进程追踪与单测断言）。 */
export type BrowserSurfaceDisposeReason = 'lru' | 'manual' | 'session_disposed';

/**
 * 校验并规范化浏览器导航地址。
 *
 * @throws Error 地址无效或协议超出 HTTP/HTTPS 白名单。
 */
export function validateAllowedBrowserUrl(raw: string): string {
  if (typeof raw !== 'string') {
    throw new Error(tMain('notifications:shell.browserErrors.urlMustBeHttp'));
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(tMain('notifications:shell.browserErrors.urlInvalid'));
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(
      tMain('notifications:shell.browserErrors.protocolDisallowed', { protocol: url.protocol }),
    );
  }
  return url.href;
}

/** 为圆角容器内缩原生视图边界，默认四边各缩进 8px，宽高至少为 1px。 */
export function computeInsetBrowserBounds(
  bounds: BrowserViewportBounds,
  insetPx = 8,
): BrowserViewportBounds {
  return {
    x: bounds.x + insetPx,
    y: bounds.y + insetPx,
    width: Math.max(1, bounds.width - 2 * insetPx),
    height: Math.max(1, bounds.height - 2 * insetPx),
  };
}

/** [Main] 供 Browser Use 自动化控制器挂载的只读生命周期与租约守卫钩子。 */
export interface BrowserSurfaceManagerHooks {
  /** 返回该表面当前是否受智能体托管或持有在途指令（LRU 驱逐时跳过受保护表面）。 */
  isSurfaceBusy?: (paneKey: BrowserSurfaceKey) => boolean;
  /** 返回该表面是否处于智能体受控态（用于阻止受控页弹窗静默唤起系统外链）。 */
  isSurfaceControlled?: (paneKey: BrowserSurfaceKey) => boolean;
  /** 受控态顶层导航/重定向域名白名单守卫（返回 `false` 时阻断未授权外域跳转）。 */
  isControlledNavigationAllowed?: (
    paneKey: BrowserSurfaceKey,
    targetUrl: string,
    context?: { readonly isRedirect?: boolean },
  ) => boolean;
  /** 受控态页面触发 `target="_blank"` 或 `window.open`（合法 HTTP/HTTPS）时在内置浏览器创建新标签页的回调。 */
  onControlledWindowOpen?: (
    sourcePaneKey: BrowserSurfaceKey,
    targetUrl: string,
    disposition: string,
  ) => void;
  /** 当表面被销毁或驱逐时通知自动化控制器撤销绑定并解绑调试通道。 */
  onSurfaceDisposed?: (
    paneKey: BrowserSurfaceKey,
    reason: BrowserSurfaceDisposeReason,
  ) => void;
}

const MAX_BROWSER_SURFACES = 16;
/** 隐藏且无活跃 AI 任务的浏览器表面空闲超时销毁阈值（10 分钟，BUG 0201）。 */
const IDLE_HIDDEN_SURFACE_TTL_MS = 10 * 60_000;
/** 后台空闲表面定期巡检周期（60 秒，BUG 0201）。 */
const IDLE_HIDDEN_SURFACE_SWEEP_MS = 60_000;
const DEFAULT_OFFSCREEN_VIEWPORT_WIDTH = 1280;
const DEFAULT_OFFSCREEN_VIEWPORT_HEIGHT = 800;
const MAX_FAVICON_FETCH_BYTES = 64 * 1024;
const MAX_FAVICON_SVG_BYTES = 32 * 1024;
const MAX_FAVICON_DATA_URL_CHARS = 16 * 1024;
const FAVICON_FETCH_TIMEOUT_MS = 4_000;
const MAX_FAVICON_CACHE_ENTRIES = 128;
/** 与渲染层 `BrowserDepthFrame`（`p-1` + `rounded-lg`）及外层 `RightSideCard`（`rounded-xl`）同心对齐的默认圆角半径（像素）。 */
const DEFAULT_BROWSER_CORNER_RADIUS_PX = 8;

/** [Main] 托管主窗口内嵌浏览器多标签预览表面及其 Chromium 导航、折叠保活、遮挡与资源生命周期。 */
export class BrowserSurfaceManager {
  private readonly surfaces = new Map<BrowserSurfaceKey, BrowserSurface>();
  private readonly occludedPanes = new Set<BrowserSurfaceKey>();
  private readonly dofOverlays = new NativeDofOverlayManager();
  private readonly faviconCache = new Map<string, string>();
  private activeSessionId: string | null = null;
  private activeSessionSafeKey: string | null = null;
  private offscreenHost: OffscreenSurfaceHost | null = null;
  private cookieChangeTimer: ReturnType<typeof setTimeout> | null = null;
  private idleSweepTimer: ReturnType<typeof setInterval> | null = null;
  private disposeCookieWatcher: (() => void) | null = null;
  private proxyManager: ProxyManager | null = null;
  private readonly registeredProxyPartitions = new Map<string, () => void>();
  private hooks: BrowserSurfaceManagerHooks = {};
  private nextFreezeToken = 1;

  constructor(
    private readonly getWindow: () => BrowserWindow | null,
    private readonly onNavigationState: (state: BrowserNavigationState) => void,
    private readonly host: BrowserSurfaceHost = electronHost,
    private readonly onCookiesChanged?: () => void,
    hooks?: BrowserSurfaceManagerHooks,
    private readonly onOpenLinkInTab?: (event: BrowserOpenLinkInTabEvent) => void,
    private readonly onSurfaceDisposed?: (event: BrowserSurfaceDisposedEvent) => void,
  ) {
    if (hooks) this.hooks = hooks;
    this.installCookieChangeWatcher();
    this.startIdleSurfaceSweeper();
  }

  /** 动态挂载自动化控制器的生命周期与租约钩子。 */
  public setHooks(hooks: BrowserSurfaceManagerHooks): void {
    this.hooks = hooks;
  }

  /** 绑定主进程代理管理器，以便将所有动态创建的预览分区实时同步至 `applyToBrowser` 代理策略（`design/0089`）。 */
  public attachProxyManager(proxyManager: ProxyManager | null): void {
    this.clearRegisteredProxyPartitions();
    this.proxyManager = proxyManager;
    if (!proxyManager) {
      return;
    }
    this.registerPartitionWithProxyManager('persist:verdor-preview');
  }

  private registerPartitionWithProxyManager(partition: string): void {
    if (!this.proxyManager || !partition || this.registeredProxyPartitions.has(partition)) {
      return;
    }
    if (typeof session?.fromPartition !== 'function') {
      return;
    }
    try {
      const targetSession = session.fromPartition(partition);
      const unregister = this.proxyManager.registerSession(targetSession, 'browser');
      this.registeredProxyPartitions.set(partition, unregister);
    } catch {
      // 忽略纯 Node 测试或受限会话环境下的分区注册异常
    }
  }

  private clearRegisteredProxyPartitions(): void {
    for (const unregister of this.registeredProxyPartitions.values()) {
      try {
        unregister();
      } catch {
        // 忽略清理异常
      }
    }
    this.registeredProxyPartitions.clear();
  }

  /** 同步当前主窗口正在查看的会话 ID（`null` 表示欢迎页），并立即挂起非前台会话的原生视图与景深光幕（BUG 0163）。 */
  public setActiveSession(sessionId: string | null): void {
    const trimmed = typeof sessionId === 'string' ? sessionId.trim() : '';
    this.activeSessionId = trimmed || null;
    this.activeSessionSafeKey = this.activeSessionId
      ? toSafeBrowserSessionKey(this.activeSessionId)
      : null;

    for (const [key, surface] of this.surfaces.entries()) {
      if (!this.isSurfaceBelongingToActiveSession(key, surface)) {
        this.suspendSingleSurface(key, surface);
      }
    }
  }

  /** 返回当前主窗口正在查看的会话 ID（欢迎页为 `null`）。 */
  public getActiveSessionId(): string | null {
    return this.activeSessionId;
  }

  /** 判断主窗口当前是否存活、可见且未最小化。 */
  public isMainWindowVisible(): boolean {
    const win = this.getWindow();
    if (!win || win.isDestroyed()) return false;
    const visible = typeof win.isVisible === 'function' ? win.isVisible() : true;
    const minimized = typeof win.isMinimized === 'function' ? win.isMinimized() : false;
    return visible && !minimized;
  }

  /** 返回指定表面关联的原生 WebContents（不存在或已销毁时返回 `null`）。 */
  public getWebContents(paneKey: BrowserSurfaceKey): Electron.WebContents | null {
    const surface = this.surfaces.get(paneKey);
    if (!surface || surface.view.webContents.isDestroyed()) return null;
    return surface.view.webContents;
  }

  /** 返回当前全部未销毁原生浏览器 `WebContentsView` 对应的操作系统进程 PID 列表（只读，`design/0101`）。 */
  public getActiveWebContentsPids(): number[] {
    const pids = new Set<number>();
    for (const surface of this.surfaces.values()) {
      const contents = surface.view.webContents;
      if (contents.isDestroyed()) continue;
      if (typeof contents.getOSProcessId === 'function') {
        const pid = contents.getOSProcessId();
        if (typeof pid === 'number' && Number.isInteger(pid) && pid > 0) {
          pids.add(pid);
        }
      }
    }
    return Array.from(pids);
  }

  /** 返回指定表面最近同步的边界矩形。 */
  public getSurfaceBounds(paneKey: BrowserSurfaceKey): BrowserViewportBounds | undefined {
    return this.surfaces.get(paneKey)?.bounds;
  }

  /** 判断指定表面是否已实例化且未销毁。 */
  public hasSurface(paneKey: BrowserSurfaceKey): boolean {
    const surface = this.surfaces.get(paneKey);
    return Boolean(surface && !surface.view.webContents.isDestroyed());
  }

  /** 判断指定表面当前是否处于遮挡/隐藏态。 */
  public isSurfaceOccluded(paneKey: BrowserSurfaceKey): boolean {
    return this.occludedPanes.has(paneKey);
  }

  /** 判断指定表面当前是否暂驻在专用离屏合成宿主 `BaseWindow` 内。 */
  public isSurfaceInOffscreenHost(paneKey: BrowserSurfaceKey): boolean {
    return this.surfaces.get(paneKey)?.hostKind === 'offscreen';
  }

  /** 列举当前全部未销毁原生浏览器表面的实时只读元数据快照。 */
  public listSurfaces(): LiveBrowserSurfaceInfo[] {
    const out: LiveBrowserSurfaceInfo[] = [];
    for (const [paneKey, surface] of this.surfaces.entries()) {
      const contents = surface.view.webContents;
      if (contents.isDestroyed()) continue;
      out.push({
        paneKey,
        url: contents.getURL(),
        title: contents.getTitle(),
        faviconUrl: surface.faviconUrl,
        ownerSessionId: surface.ownerSessionId,
        ownerSessionSafeKey: surface.ownerSessionSafeKey,
        isolatedSessionId: surface.isolatedSessionId,
      });
    }
    return out;
  }

  /**
   * 按用户默认预览分区（`persist:verdor-preview`）确保目标表面存在（供智能体免交接自动拉起懒加载用户标签页）。
   */
  public ensureUserSurface(
    paneKey: BrowserSurfaceKey,
    sessionId: string,
    bounds?: BrowserViewportBounds,
    options?: EnsureIsolatedSurfaceOptions,
  ): Electron.WebContents {
    validatePaneKey(paneKey);
    const hiddenOffscreen = Boolean(options?.hiddenOffscreen);
    const trimmedSessionId = sessionId.trim();
    const parsedSessionKey = parseBrowserSurfaceKey(paneKey)?.sessionKey ?? null;
    const ownerSessionSafeKey =
      parsedSessionKey ?? (trimmedSessionId ? toSafeBrowserSessionKey(trimmedSessionId) : null);

    const existing = this.getSurface(paneKey);
    if (existing) {
      this.touchSurface(paneKey, existing);
      if (trimmedSessionId) existing.ownerSessionId = trimmedSessionId;
      if (ownerSessionSafeKey) existing.ownerSessionSafeKey = ownerSessionSafeKey;
      if (hiddenOffscreen) {
        this.occludedPanes.add(paneKey);
        this.setSurfaceDofMode(paneKey, 'idle');
        if (bounds) {
          validateBounds(bounds);
          existing.bounds = computeInsetBrowserBounds(bounds, bounds.insetPx ?? 0);
          if (bounds.cornerRadiusPx !== undefined) {
            this.applySurfaceBorderRadius(existing, bounds.cornerRadiusPx);
          }
        }
        this.attachViewToOffscreenHost(existing, existing.bounds);
      } else if (bounds) {
        this.syncBounds(paneKey, bounds);
      }
      return existing.view.webContents;
    }

    if (hiddenOffscreen) {
      this.occludedPanes.add(paneKey);
    }
    const surface = this.createSurface(paneKey, 'persist:verdor-preview', {
      hiddenOffscreen,
      ownerSessionId: trimmedSessionId || undefined,
      ownerSessionSafeKey,
      initialBounds: bounds,
    });
    if (!hiddenOffscreen && bounds) {
      this.syncBounds(paneKey, bounds);
    }
    return surface.view.webContents;
  }

  /**
   * 若既有表面当前处于主窗口隐藏/遮挡态，将其无损迁入离屏宿主以保证后台 CDP 与截图可渲染。
   */
  public ensureSurfaceRenderableOffscreen(
    paneKey: BrowserSurfaceKey,
    bounds?: BrowserViewportBounds,
  ): void {
    const surface = this.surfaces.get(paneKey);
    if (!surface || surface.view.webContents.isDestroyed()) return;
    if (this.occludedPanes.has(paneKey) && surface.hostKind === 'main') {
      this.attachViewToOffscreenHost(surface, bounds ?? surface.bounds);
    }
  }

  /** 同步穿透式景深光幕；Linux 的原生滚动条槽位由外围景深框包围。 */
  public setSurfaceDofMode(paneKey: BrowserSurfaceKey, mode: InwardDofOverlayMode): void {
    const surface = this.surfaces.get(paneKey);
    if (!surface || surface.view.webContents.isDestroyed()) {
      this.dofOverlays.dispose(paneKey);
      return;
    }
    surface.desiredDofMode = mode;
    // 用户手动打开的主窗口标签页切入 AI 接管/待命模式时显式关闭后台节流，保障自动化指令零卡顿。
    if (mode !== 'idle') {
      this.setSurfaceBackgroundThrottling(surface, false);
    }
    this.syncEffectiveDofOverlay(paneKey, surface);
  }

  /** 判断指定表面是否处于实机可视化节律模式（虚拟鼠标滑行、流式打字与截图海浪动效）。 */
  public isSurfaceVisualPacingEnabled(paneKey: BrowserSurfaceKey): boolean {
    const surface = this.surfaces.get(paneKey);
    if (!surface || surface.view.webContents.isDestroyed()) return false;
    if (this.occludedPanes.has(paneKey) || surface.hostKind !== 'main') return false;
    if (!this.isSurfaceBelongingToActiveSession(paneKey, surface)) return false;
    return this.dofOverlays.isVisualPacingActive(paneKey);
  }

  /** 驱动虚拟 AI 鼠标沿自然弧线飞向指定坐标，并返回飞行时长（毫秒）供控制器等待到位后点击。 */
  public moveVirtualCursor(
    paneKey: BrowserSurfaceKey,
    x: number,
    y: number,
  ): { fromX: number; fromY: number; durationMs: number } {
    if (!this.isSurfaceVisualPacingEnabled(paneKey)) {
      return { fromX: x, fromY: y, durationMs: 0 };
    }
    return this.dofOverlays.moveVirtualCursor(paneKey, x, y);
  }

  /** 在虚拟 AI 鼠标落点播放按下弹起与水波涟漪反馈。 */
  public pulseVirtualCursorClick(paneKey: BrowserSurfaceKey, x: number, y: number): void {
    if (!this.isSurfaceVisualPacingEnabled(paneKey)) return;
    this.dofOverlays.pulseVirtualCursorClick(paneKey, x, y);
  }

  /** 在虚拟 AI 鼠标落点播放顺应滚动方向的流光脉冲反馈。 */
  public pulseVirtualCursorScroll(
    paneKey: BrowserSurfaceKey,
    x: number,
    y: number,
    deltaX: number,
    deltaY: number,
  ): void {
    if (!this.isSurfaceVisualPacingEnabled(paneKey)) return;
    this.dofOverlays.pulseVirtualCursorScroll(paneKey, x, y, deltaX, deltaY);
  }

  /** 隐藏虚拟 AI 鼠标。 */
  public hideVirtualCursor(paneKey: BrowserSurfaceKey): void {
    this.dofOverlays.hideVirtualCursor(paneKey);
  }

  /** 触发截图液态海浪光波扫屏与四边边框高光浪涌。 */
  public triggerScreenshotWave(paneKey: BrowserSurfaceKey): void {
    if (!this.isSurfaceVisualPacingEnabled(paneKey)) return;
    this.dofOverlays.triggerScanWave(paneKey);
  }

  /** 在受控浏览器表面首次人工单击时短暂浮现“再点一次以接管控制”轻提示气泡。 */
  public showTakeoverHint(
    paneKey: BrowserSurfaceKey,
    message: string,
    x?: number,
    y?: number,
  ): void {
    const surface = this.surfaces.get(paneKey);
    if (!surface || surface.view.webContents.isDestroyed()) return;
    if (this.occludedPanes.has(paneKey) || surface.hostKind !== 'main') return;
    if (!this.isSurfaceBelongingToActiveSession(paneKey, surface)) return;
    this.dofOverlays.showTakeoverHint(paneKey, message, x, y);
  }

  /**
   * 切离会话时批量挂起归属该会话的全部原生浏览器表面（绝不销毁视图或分离调试器）。
   *
   * @remarks
   * - 立即关闭并销毁每个匹配表面的透明景深覆盖层，杜绝跨会话穿透；
   * - 受控活跃表面迁入专用离屏宿主 `BaseWindow` 维持活跃合成（保证后台 CDP 与 `fromSurface: true` 截图零超时）；
   * - 空闲手动表面留在主窗口内执行 `view.setVisible(false)`，零额外离屏合成开销。
   */
  public suspendSessionSurfaces(sessionId: string): void {
    const trimmed = typeof sessionId === 'string' ? sessionId.trim() : '';
    if (!trimmed) return;
    const targetSafeKey = toSafeBrowserSessionKey(trimmed);

    for (const [key, surface] of this.surfaces.entries()) {
      if (!this.matchesSession(key, surface, trimmed, targetSafeKey)) continue;
      this.suspendSingleSurface(key, surface);
    }
  }

  private suspendSingleSurface(key: BrowserSurfaceKey, surface: BrowserSurface): void {
    if (surface.view.webContents.isDestroyed()) {
      this.cleanupDestroyedSurface(key, surface);
      return;
    }
    // 隐藏瞬间刷新活跃时间戳，确保用户切离后至少享有完整的 10 分钟隐藏保活宽限（BUG 0201 / 0163）。
    surface.lastActiveAt = Date.now();
    this.clearPendingFreeze(surface);
    this.occludedPanes.add(key);
    this.setSurfaceDofMode(key, 'idle');

    const isControlledActive =
      this.hooks.isSurfaceBusy || this.hooks.isSurfaceControlled
        ? Boolean(this.hooks.isSurfaceBusy?.(key) || this.hooks.isSurfaceControlled?.(key))
        : Boolean(surface.isolatedSessionId);

    if (isControlledActive) {
      this.attachViewToOffscreenHost(surface, surface.bounds);
    } else if (surface.hostKind === 'main') {
      surface.view.setVisible(false);
      this.setSurfaceBackgroundThrottling(surface, true);
    }
  }

  /**
   * 回收隐藏/非活跃且无 AI 任务占用的超期空闲浏览器表面，释放对应的 Chromium Helper 进程与 GPU 纹理（BUG 0201）。
   *
   * @returns 本轮回收的表面数量
   */
  public evictIdleHiddenSurfaces(
    nowMs = Date.now(),
    ttlMs = IDLE_HIDDEN_SURFACE_TTL_MS,
  ): number {
    const staleKeys: BrowserSurfaceKey[] = [];
    for (const [key, surface] of this.surfaces.entries()) {
      if (this.isSurfaceControlledOrBusy(key, surface)) continue;
      const hiddenOrInactive =
        this.occludedPanes.has(key) || !this.isSurfaceBelongingToActiveSession(key, surface);
      if (!hiddenOrInactive) continue;
      if (nowMs - surface.lastActiveAt >= ttlMs) {
        staleKeys.push(key);
      }
    }
    for (const key of staleKeys) {
      this.disposeView(key, 'lru');
    }
    return staleKeys.length;
  }

  /**
   * 欢迎态无缝接力至新建会话时，将归属 `fromSessionKey` 的存活原生浏览器表面原地重绑定至 `toSessionId`，
   * 绝不销毁 `webContents` 或触发页面重载（`design/0102`）。
   */
  public rebindSessionSurfaces(
    fromSessionKey: string,
    toSessionId: string,
  ): { reboundCount: number } {
    const trimmedFrom = typeof fromSessionKey === 'string' ? fromSessionKey.trim() : '';
    const trimmedTo = typeof toSessionId === 'string' ? toSessionId.trim() : '';
    if (!trimmedFrom || !trimmedTo) {
      return { reboundCount: 0 };
    }
    const fromSafe = toSafeBrowserSessionKey(trimmedFrom);
    const toSafe = toSafeBrowserSessionKey(trimmedTo);
    if (fromSafe === toSafe) {
      return { reboundCount: 0 };
    }

    let reboundCount = 0;
    const reboundSurfaces: BrowserSurface[] = [];
    for (const [oldKey, surface] of [...this.surfaces.entries()]) {
      if (this.surfaces.get(oldKey) !== surface) continue;
      if (!this.matchesSession(oldKey, surface, trimmedFrom, fromSafe)) continue;

      const hadPendingFreeze = surface.pendingFreezeToken !== undefined;
      this.clearPendingFreeze(surface);
      surface.snapshot = undefined;

      if (surface.view.webContents.isDestroyed()) {
        this.cleanupDestroyedSurface(oldKey, surface);
        continue;
      }

      const parsed = parseBrowserSurfaceKey(oldKey);
      if (!parsed) {
        continue;
      }
      const newKey = formatSessionBrowserSurfaceKey(trimmedTo, parsed.paneKey, parsed.tabId);
      if (newKey !== oldKey && this.surfaces.has(newKey)) {
        this.disposeView(newKey, 'manual');
      }

      this.surfaces.delete(oldKey);
      surface.key = newKey;
      surface.ownerSessionId = trimmedTo;
      surface.ownerSessionSafeKey = toSafe;
      surface.lastActiveAt = Date.now();
      this.surfaces.set(newKey, surface);

      if (this.occludedPanes.has(oldKey)) {
        this.occludedPanes.delete(oldKey);
        this.occludedPanes.add(newKey);
      }
      this.dofOverlays.rebindKey(oldKey, newKey);

      if (hadPendingFreeze && this.occludedPanes.has(newKey) && surface.hostKind === 'main') {
        surface.view.setVisible(false);
        this.applyHiddenThrottlingIfIdle(newKey, surface);
      }

      reboundSurfaces.push(surface);
      reboundCount += 1;
    }

    if (this.activeSessionSafeKey === fromSafe || this.activeSessionId === trimmedFrom) {
      this.activeSessionId = trimmedTo;
      this.activeSessionSafeKey = toSafe;
    }

    for (const surface of reboundSurfaces) {
      if (surface.desiredDofMode !== 'idle' && !surface.view.webContents.isDestroyed()) {
        this.syncEffectiveDofOverlay(surface.key, surface);
      }
    }

    return { reboundCount };
  }

  /**
   * 批量销毁归属指定会话的全部原生浏览器表面（含离屏宿主内与主窗口内视图），供会话删除/归档时调用。
   */
  public disposeSessionSurfaces(sessionId: string): void {
    const trimmed = typeof sessionId === 'string' ? sessionId.trim() : '';
    if (!trimmed) return;
    const targetSafeKey = toSafeBrowserSessionKey(trimmed);

    const matchedKeys: BrowserSurfaceKey[] = [];
    for (const [key, surface] of this.surfaces.entries()) {
      if (this.matchesSession(key, surface, trimmed, targetSafeKey)) {
        matchedKeys.push(key);
      }
    }
    for (const key of matchedKeys) {
      this.disposeView(key, 'session_disposed');
    }
    for (const key of [...this.occludedPanes]) {
      if (parseBrowserSurfaceKey(key)?.sessionKey === targetSafeKey) {
        this.occludedPanes.delete(key);
      }
    }
  }

  /**
   * 为智能体新建会话专属的隔离非持久化表面（`verdor-ai-<sessionId>`，不与用户手工登录分区混用）。
   *
   * @remarks
   * 当 `options?.hiddenOffscreen === true` 时，视图直接挂入不可见离屏宿主 `BaseWindow` 并关闭后台节流，
   * 标记为遮挡态，绝不挂载至主窗口也绝不激活透明景深光幕。
   */
  public ensureIsolatedSurface(
    paneKey: BrowserSurfaceKey,
    sessionId: string,
    bounds?: BrowserViewportBounds,
    options?: EnsureIsolatedSurfaceOptions,
  ): Electron.WebContents {
    validatePaneKey(paneKey);
    const hiddenOffscreen = Boolean(options?.hiddenOffscreen);
    const trimmedSessionId = sessionId.trim();
    const parsedSessionKey = parseBrowserSurfaceKey(paneKey)?.sessionKey ?? null;
    const ownerSessionSafeKey =
      parsedSessionKey ?? (trimmedSessionId ? toSafeBrowserSessionKey(trimmedSessionId) : null);

    const existing = this.getSurface(paneKey);
    if (existing) {
      this.touchSurface(paneKey, existing);
      if (trimmedSessionId) existing.ownerSessionId = trimmedSessionId;
      if (ownerSessionSafeKey) existing.ownerSessionSafeKey = ownerSessionSafeKey;
      if (hiddenOffscreen) {
        this.occludedPanes.add(paneKey);
        this.setSurfaceDofMode(paneKey, 'idle');
        if (bounds) {
          validateBounds(bounds);
          existing.bounds = computeInsetBrowserBounds(bounds, bounds.insetPx ?? 0);
          if (bounds.cornerRadiusPx !== undefined) {
            this.applySurfaceBorderRadius(existing, bounds.cornerRadiusPx);
          }
        }
        this.attachViewToOffscreenHost(existing, existing.bounds);
      } else if (bounds) {
        this.syncBounds(paneKey, bounds);
      }
      return existing.view.webContents;
    }

    const safePartitionSession =
      sessionId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'session';
    if (hiddenOffscreen) {
      this.occludedPanes.add(paneKey);
    }
    const surface = this.createSurface(paneKey, `verdor-ai-${safePartitionSession}`, {
      hiddenOffscreen,
      ownerSessionId: trimmedSessionId || undefined,
      ownerSessionSafeKey,
      isolatedSessionId: trimmedSessionId || safePartitionSession,
      initialBounds: bounds,
    });
    if (!hiddenOffscreen && bounds) {
      this.syncBounds(paneKey, bounds);
    }
    return surface.view.webContents;
  }

  private static readonly NAVIGATE_TIMEOUT_MS = 30_000;
  private static readonly CAPTURE_TIMEOUT_MS = 5_000;
  private static readonly DEFERRED_HIDE_TIMEOUT_MS = 180;
  private static readonly COOKIE_EXPORT_TIMEOUT_MS = 5_000;

  private static withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    });
    return Promise.race([promise, timeout]).finally(() => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    });
  }

  /** 校验 URL 后创建或复用表面，并等待页面加载（带超时预算，防止挂起阻断 IPC）。 */
  public async navigate(
    paneKey: BrowserSurfaceKey,
    rawUrl: string,
    bounds: BrowserViewportBounds,
  ): Promise<void> {
    const url = validateAllowedBrowserUrl(rawUrl);
    validatePaneKey(paneKey);
    validateBounds(bounds);
    const surface = this.getSurface(paneKey) ?? this.createSurface(paneKey);
    if (surface.view.webContents.isDestroyed()) return;
    this.touchSurface(paneKey, surface);
    this.syncBounds(paneKey, bounds);
    if (surface.view.webContents.isDestroyed()) return;
    await BrowserSurfaceManager.withTimeout(
      surface.view.webContents.loadURL(url),
      BrowserSurfaceManager.NAVIGATE_TIMEOUT_MS,
      tMain('notifications:shell.browserErrors.navigateTimeout'),
    );
  }

  /** 存在上一条记录时沿 Chromium 历史栈后退。 */
  public goBack(paneKey: BrowserSurfaceKey): void {
    const surface = this.getSurface(paneKey);
    if (!surface || surface.view.webContents.isDestroyed()) return;
    const history = surface.view.webContents.navigationHistory;
    if (history?.canGoBack()) history.goBack();
  }

  /** 存在下一条记录时沿 Chromium 历史栈前进。 */
  public goForward(paneKey: BrowserSurfaceKey): void {
    const surface = this.getSurface(paneKey);
    if (!surface || surface.view.webContents.isDestroyed()) return;
    const history = surface.view.webContents.navigationHistory;
    if (history?.canGoForward()) history.goForward();
  }

  /** 刷新指定表面的当前页面。 */
  public reload(paneKey: BrowserSurfaceKey): void {
    const surface = this.getSurface(paneKey);
    if (!surface || surface.view.webContents.isDestroyed()) return;
    surface.view.webContents.reload();
  }

  /** 以独立窗口打开指定表面的 Chromium DevTools。 */
  public openDevTools(paneKey: BrowserSurfaceKey): void {
    const surface = this.getSurface(paneKey);
    if (!surface || surface.view.webContents.isDestroyed()) return;
    surface.view.webContents.openDevTools({ mode: 'detach' });
  }

  /** 记录内缩边界，遮挡或折叠保活期间延后至恢复可见时应用；若视图正驻留离屏宿主且当前会话已激活未遮挡则无损迁回主窗口。 */
  public syncBounds(paneKey: BrowserSurfaceKey, bounds: BrowserViewportBounds): void {
    const surface = this.getSurface(paneKey);
    validateBounds(bounds);
    if (!surface || surface.view.webContents.isDestroyed()) return;

    const insetPx = bounds.insetPx ?? 8;
    surface.bounds = computeInsetBrowserBounds(bounds, insetPx);
    if (bounds.cornerRadiusPx !== undefined) {
      this.applySurfaceBorderRadius(surface, bounds.cornerRadiusPx);
    }
    const dofBounds: BrowserViewportBounds = {
      ...surface.bounds,
      cornerRadiusPx: surface.cornerRadiusPx,
    };
    if (!this.occludedPanes.has(paneKey)) {
      if (surface.hostKind === 'offscreen') {
        if (this.isSurfaceBelongingToActiveSession(paneKey, surface)) {
          this.attachViewToMainWindow(surface);
          surface.view.setBounds(surface.bounds);
          surface.view.setVisible(true);
          this.syncEffectiveDofOverlay(paneKey, surface);
        }
        return;
      }
      surface.view.setBounds(surface.bounds);
    }
    this.dofOverlays.syncBounds(paneKey, dofBounds);
  }

  /**
   * 冻结原生视图并返回末帧，或恢复视图至最近同步的边界（离屏宿主内的受控视图将在切回其活跃会话时原位无损迁回主窗口）。
   *
   * @remarks
   * - `occluded === true` 且 `options?.deferHide === true` 时采用两阶段双缓冲冻结：先在原生视图保持可见时截取
   *   JPEG 二进制快照并返回 `freezeToken`，待渲染层将底图落屏后调用 {@link commitOccludedHidden} 隐藏原生层
   *   （附 180ms 兜底定时器防永久悬挂）；
   * - `occluded === false` 时可选携带 `options?.bounds` 单跳原子更新边界并恢复显示；
   * - 截图失败时仍保持隐藏，过期截图在恢复或销毁后直接丢弃；隐藏期间完整保留页面实例与滚动状态。
   */
  public async setOccluded(
    paneKey: BrowserSurfaceKey,
    occluded: boolean,
    options?: BrowserOccludedOptions,
  ): Promise<BrowserOccludedResult> {
    const surface = this.getSurface(paneKey);
    if (typeof occluded !== 'boolean') {
      throw new Error(tMain('notifications:shell.browserErrors.occludedMustBeBool'));
    }
    if (options?.bounds) {
      validateBounds(options.bounds);
    }

    if (!occluded) {
      if (!surface || surface.view.webContents.isDestroyed()) {
        this.occludedPanes.delete(paneKey);
        return { surfaceMissing: true };
      }
      if (!this.isSurfaceBelongingToActiveSession(paneKey, surface)) {
        // 拒绝将非当前活跃会话的表面恢复到前台主窗口或点亮其景深光幕。
        this.clearPendingFreeze(surface);
        this.occludedPanes.add(paneKey);
        this.dofOverlays.dispose(paneKey);
        return { rejectedInactiveSession: true };
      }
      this.occludedPanes.delete(paneKey);
      this.touchSurface(paneKey, surface);
      this.clearPendingFreeze(surface);
      surface.snapshot = undefined;
      if (options?.bounds) {
        surface.bounds = computeInsetBrowserBounds(options.bounds, options.bounds.insetPx ?? 8);
        if (options.bounds.cornerRadiusPx !== undefined) {
          this.applySurfaceBorderRadius(surface, options.bounds.cornerRadiusPx);
        }
      }
      if (surface.hostKind === 'offscreen') {
        this.attachViewToMainWindow(surface);
      }
      if (!surface.view.webContents.isDestroyed()) {
        if (surface.bounds) surface.view.setBounds(surface.bounds);
        surface.view.setVisible(true);
        this.setSurfaceBackgroundThrottling(surface, false);
        this.syncEffectiveDofOverlay(paneKey, surface);
      }
      return {};
    }

    this.occludedPanes.add(paneKey);
    this.dofOverlays.setOccluded(paneKey, true);
    if (!surface || surface.view.webContents.isDestroyed()) return {};
    // 隐藏瞬间刷新活跃时间戳，确保折叠/遮挡后享有完整 10 分钟隐藏宽限（BUG 0201 / 0163）。
    surface.lastActiveAt = Date.now();
    if (surface.hostKind === 'offscreen') {
      // 离屏宿主内视图需保持 view.setVisible(true) 以维持 Chromium 合成帧产出，绝不切 false。
      this.clearPendingFreeze(surface);
      return {};
    }

    const deferHide = Boolean(options?.deferHide);
    if (!surface.snapshot) {
      if (deferHide) {
        const freezeToken = this.nextFreezeToken++;
        this.clearPendingFreeze(surface);
        surface.pendingFreezeToken = freezeToken;
        surface.pendingFreezeTimer = setTimeout(() => {
          const currentKey = surface.key;
          if (
            this.surfaces.get(currentKey) === surface &&
            surface.pendingFreezeToken === freezeToken &&
            this.occludedPanes.has(currentKey) &&
            surface.hostKind === 'main' &&
            !surface.view.webContents.isDestroyed()
          ) {
            surface.pendingFreezeTimer = undefined;
            surface.pendingFreezeToken = undefined;
            surface.view.setVisible(false);
            this.applyHiddenThrottlingIfIdle(currentKey, surface);
          }
        }, BrowserSurfaceManager.DEFERRED_HIDE_TIMEOUT_MS);

        surface.snapshot = BrowserSurfaceManager.withTimeout(
          captureWithoutEmbeddedDof(surface.view.webContents, () =>
            surface.view.webContents.capturePage(undefined, { stayHidden: true }),
          ),
          BrowserSurfaceManager.CAPTURE_TIMEOUT_MS,
          tMain('notifications:shell.browserErrors.captureTimeout'),
        ).then(
          (image) => {
            const currentKey = surface.key;
            if (
              this.surfaces.get(currentKey) !== surface ||
              !this.occludedPanes.has(currentKey) ||
              surface.pendingFreezeToken !== freezeToken
            ) {
              return {};
            }
            const encoded = encodeCapturedSnapshot(image);
            if (!encoded.snapshotBytes && !encoded.snapshotDataUrl) {
              this.clearPendingFreeze(surface);
              if (surface.hostKind === 'main' && !surface.view.webContents.isDestroyed()) {
                surface.view.setVisible(false);
                this.applyHiddenThrottlingIfIdle(currentKey, surface);
              }
              return {};
            }
            return { ...encoded, freezeToken };
          },
          () => {
            const currentKey = surface.key;
            if (
              this.surfaces.get(currentKey) === surface &&
              surface.pendingFreezeToken === freezeToken &&
              this.occludedPanes.has(currentKey)
            ) {
              this.clearPendingFreeze(surface);
              if (surface.hostKind === 'main' && !surface.view.webContents.isDestroyed()) {
                surface.view.setVisible(false);
                this.applyHiddenThrottlingIfIdle(currentKey, surface);
              }
            }
            return {};
          },
        );
      } else {
        this.clearPendingFreeze(surface);
        if (surface.view.webContents.isDestroyed()) return {};
        surface.snapshot = BrowserSurfaceManager.withTimeout(
          captureWithoutEmbeddedDof(surface.view.webContents, () =>
            surface.view.webContents.capturePage(undefined, { stayHidden: true }),
          ),
          BrowserSurfaceManager.CAPTURE_TIMEOUT_MS,
          tMain('notifications:shell.browserErrors.captureTimeout'),
        )
          .then(
            (image) => encodeCapturedSnapshot(image),
            () => ({}),
          )
          .finally(() => {
            const currentKey = surface.key;
            if (
              this.surfaces.get(currentKey) === surface &&
              this.occludedPanes.has(currentKey) &&
              surface.hostKind === 'main' &&
              !surface.view.webContents.isDestroyed()
            ) {
              this.applyHiddenThrottlingIfIdle(currentKey, surface);
            }
          });
        if (!surface.view.webContents.isDestroyed()) {
          surface.view.setVisible(false);
        }
      }
    } else if (!deferHide) {
      // 若调用方要求立即隐藏且此前处于待落屏延迟隐藏态，立刻兑现隐藏并在快照结束后按需开启节流。
      this.clearPendingFreeze(surface);
      if (!surface.view.webContents.isDestroyed()) {
        surface.view.setVisible(false);
        void surface.snapshot.finally(() => {
          const currentKey = surface.key;
          if (
            this.surfaces.get(currentKey) === surface &&
            this.occludedPanes.has(currentKey) &&
            surface.hostKind === 'main' &&
            !surface.view.webContents.isDestroyed()
          ) {
            this.applyHiddenThrottlingIfIdle(currentKey, surface);
          }
        });
      }
    }

    const snapshot = surface.snapshot;
    const result = await snapshot;
    return this.surfaces.get(surface.key) === surface && surface.snapshot === snapshot ? result : {};
  }

  /**
   * 两阶段双缓冲冻结落屏确认：渲染层绘制完静帧快照后按令牌正式隐藏原生 `WebContentsView`。
   *
   * @remarks 过期令牌或已解除遮挡的表面直接安全忽略，杜绝并发竞态误隐藏。
   */
  public commitOccludedHidden(paneKey: BrowserSurfaceKey, freezeToken: number): void {
    const surface = this.getSurface(paneKey);
    if (!Number.isSafeInteger(freezeToken)) {
      throw new Error(tMain('notifications:shell.browserErrors.freezeTokenInvalid'));
    }
    if (!surface || surface.view.webContents.isDestroyed() || surface.hostKind !== 'main') {
      return;
    }
    if (!this.occludedPanes.has(paneKey) || surface.pendingFreezeToken !== freezeToken) {
      return;
    }
    this.clearPendingFreeze(surface);
    surface.view.setVisible(false);
    this.applyHiddenThrottlingIfIdle(paneKey, surface);
  }

  /**
   * 单跳原子同步最新视口边界并恢复原生 `WebContentsView` 可见（合并 `syncBounds` 与 `setOccluded(false)`）。
   * 若目标表面已被主进程空闲或容量驱逐，返回 `{ surfaceMissing: true }` 提示渲染层重新加载。
   */
  public async revealSurface(
    paneKey: BrowserSurfaceKey,
    bounds: BrowserViewportBounds,
  ): Promise<BrowserOccludedResult> {
    validateBounds(bounds);
    return this.setOccluded(paneKey, false, { bounds });
  }

  /** 移除表面视图、卸载菜单并关闭对应 WebContents，重复调用安全。 */
  public disposeView(
    paneKey: BrowserSurfaceKey,
    reason: BrowserSurfaceDisposeReason = 'manual',
  ): void {
    validatePaneKey(paneKey);
    const surface = this.surfaces.get(paneKey);
    this.occludedPanes.delete(paneKey);
    this.dofOverlays.dispose(paneKey);
    if (!surface) return;

    this.clearPendingFreeze(surface);
    this.surfaces.delete(paneKey);
    this.hooks.onSurfaceDisposed?.(paneKey, reason);
    this.onSurfaceDisposed?.({ paneKey, reason });
    try {
      if (surface.hostKind === 'offscreen') {
        if (this.offscreenHost && !this.offscreenHost.isDestroyed()) {
          this.offscreenHost.contentView.removeChildView(surface.view);
        }
        this.disposeOffscreenHostIfUnused();
      } else if (surface.window && !surface.window.isDestroyed()) {
        surface.window.contentView.removeChildView(surface.view);
      }
    } catch {
      // 忽略底层视图已销毁时的移除异常
    }
    try {
      surface.disposeMenu();
    } catch {
      // 忽略已销毁视图的菜单卸载异常
    }
    const contents = surface.view.webContents;
    if (!contents.isDestroyed()) contents.close({ waitForBeforeUnload: false });
  }

  /** 回收全部表面、离屏宿主并注销 Cookie 变更监听器，供主窗口关闭和应用退出时调用。 */
  public disposeAll(): void {
    for (const paneKey of [...this.surfaces.keys()]) this.disposeView(paneKey, 'manual');
    this.dofOverlays.disposeAll();
    this.occludedPanes.clear();
    if (this.offscreenHost) {
      if (!this.offscreenHost.isDestroyed()) {
        this.offscreenHost.destroy();
      }
      this.offscreenHost = null;
    }
    if (this.cookieChangeTimer !== null) {
      clearTimeout(this.cookieChangeTimer);
      this.cookieChangeTimer = null;
    }
    if (this.idleSweepTimer !== null) {
      clearInterval(this.idleSweepTimer);
      this.idleSweepTimer = null;
    }
    this.disposeCookieWatcher?.();
    this.disposeCookieWatcher = null;
    this.clearRegisteredProxyPartitions();
  }

  private startIdleSurfaceSweeper(): void {
    const timer = setInterval(() => {
      this.evictIdleHiddenSurfaces();
    }, IDLE_HIDDEN_SURFACE_SWEEP_MS);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
    this.idleSweepTimer = timer;
  }

  private isSurfaceControlledOrBusy(paneKey: BrowserSurfaceKey, surface: BrowserSurface): boolean {
    return Boolean(
      this.hooks.isSurfaceBusy?.(paneKey) ||
        this.hooks.isSurfaceControlled?.(paneKey) ||
        surface.desiredDofMode !== 'idle',
    );
  }

  private setSurfaceBackgroundThrottling(surface: BrowserSurface, throttled: boolean): void {
    const contents = surface.view.webContents;
    if (!contents.isDestroyed() && typeof contents.setBackgroundThrottling === 'function') {
      contents.setBackgroundThrottling(throttled);
    }
  }

  private applyHiddenThrottlingIfIdle(paneKey: BrowserSurfaceKey, surface: BrowserSurface): void {
    if (!this.isSurfaceControlledOrBusy(paneKey, surface)) {
      this.setSurfaceBackgroundThrottling(surface, true);
    }
  }

  private installCookieChangeWatcher(): void {
    if (!this.onCookiesChanged) return;
    if (typeof session?.fromPartition !== 'function') return;
    try {
      const previewSession = session.fromPartition('persist:verdor-preview');
      const handleChanged = () => {
        if (this.cookieChangeTimer !== null) {
          clearTimeout(this.cookieChangeTimer);
        }
        this.cookieChangeTimer = setTimeout(() => {
          this.cookieChangeTimer = null;
          this.onCookiesChanged?.();
        }, 250);
      };
      previewSession.cookies.on('changed', handleChanged);
      this.disposeCookieWatcher = () => {
        previewSession.cookies.removeListener('changed', handleChanged);
      };
    } catch {
      // 忽略测试环境或非标准 Electron 会话下无法挂载监听器的异常
    }
  }

  /**
   * 导出旧版 Electron `persist:verdor-preview` 分区中的全部 HTTP/HTTPS Cookie，
   * 供首次接入 Daemon 统一内置浏览器时执行一次性平滑迁移。
   */
  public async exportLegacyCookies(): Promise<DaemonBrowserCookieEntry[]> {
    const previewSession = session.fromPartition('persist:verdor-preview');
    const rawCookies = await BrowserSurfaceManager.withTimeout(
      previewSession.cookies.get({}),
      BrowserSurfaceManager.COOKIE_EXPORT_TIMEOUT_MS,
      tMain('notifications:shell.browserErrors.exportCookiesTimeout'),
    );
    const out: DaemonBrowserCookieEntry[] = [];
    for (const c of rawCookies) {
      if (!c.name || !c.domain) continue;
      out.push({
        name: c.name,
        value: c.value ?? '',
        domain: c.domain,
        path: c.path || '/',
        secure: Boolean(c.secure),
        httpOnly: Boolean(c.httpOnly),
        sameSite:
          c.sameSite === 'strict'
            ? 'Strict'
            : c.sameSite === 'lax'
              ? 'Lax'
              : c.sameSite === 'no_restriction'
                ? 'None'
                : undefined,
        expirationUnixSec: typeof c.expirationDate === 'number' ? c.expirationDate : undefined,
      });
    }
    return out;
  }

  /** 在 Daemon 确认完成迁移导入后，清理旧版 `persist:verdor-preview` 分区 Cookie 避免两套 Cookie 并存。 */
  public async clearLegacyCookies(): Promise<void> {
    const previewSession = session.fromPartition('persist:verdor-preview');
    await previewSession.clearStorageData({ storages: ['cookies'] });
  }

  /** 语言切换后为全部存活的内嵌浏览器表面重新挂载本地化右键上下文菜单。 */
  public refreshLocale(): void {
    for (const surface of this.surfaces.values()) {
      const contents = surface.view.webContents;
      if (contents.isDestroyed()) continue;
      try {
        surface.disposeMenu();
      } catch {
        // 忽略旧菜单卸载异常
      }
      surface.disposeMenu = this.installSurfaceContextMenu(surface, contents);
    }
  }

  // ==============================
  // 私有视图装配与事件守卫
  // ==============================

  private clearPendingFreeze(surface: BrowserSurface): void {
    if (surface.pendingFreezeTimer !== undefined) {
      clearTimeout(surface.pendingFreezeTimer);
      surface.pendingFreezeTimer = undefined;
    }
    surface.pendingFreezeToken = undefined;
  }

  private cleanupDestroyedSurface(
    paneKey: BrowserSurfaceKey,
    surface: BrowserSurface,
    reason: BrowserSurfaceDisposeReason = 'manual',
  ): void {
    if (this.surfaces.get(paneKey) !== surface) return;
    this.clearPendingFreeze(surface);
    this.surfaces.delete(paneKey);
    this.occludedPanes.delete(paneKey);
    this.dofOverlays.dispose(paneKey);
    this.hooks.onSurfaceDisposed?.(paneKey, reason);
    this.onSurfaceDisposed?.({ paneKey, reason });
    try {
      if (surface.hostKind === 'offscreen') {
        if (this.offscreenHost && !this.offscreenHost.isDestroyed()) {
          this.offscreenHost.contentView.removeChildView(surface.view);
        }
        this.disposeOffscreenHostIfUnused();
      } else if (surface.window && !surface.window.isDestroyed()) {
        surface.window.contentView.removeChildView(surface.view);
      }
    } catch {
      // 忽略底层视图已销毁时的移除异常
    }
    try {
      surface.disposeMenu();
    } catch {
      // 忽略已销毁视图的菜单卸载异常
    }
  }

  private getSurface(paneKey: BrowserSurfaceKey): BrowserSurface | undefined {
    validatePaneKey(paneKey);
    const surface = this.surfaces.get(paneKey);
    if (!surface) return undefined;
    if (surface.view.webContents.isDestroyed()) {
      this.cleanupDestroyedSurface(paneKey, surface);
      return undefined;
    }
    return surface;
  }

  private touchSurface(paneKey: BrowserSurfaceKey, surface: BrowserSurface): void {
    surface.lastActiveAt = Date.now();
    this.surfaces.delete(paneKey);
    this.surfaces.set(paneKey, surface);
  }

  private matchesSession(
    paneKey: BrowserSurfaceKey,
    surface: BrowserSurface,
    rawSessionId: string,
    safeSessionKey: string,
  ): boolean {
    const parsedKey = parseBrowserSurfaceKey(paneKey)?.sessionKey ?? null;
    if (parsedKey !== null && parsedKey === safeSessionKey) return true;
    if (surface.ownerSessionId && surface.ownerSessionId === rawSessionId) return true;
    if (surface.ownerSessionSafeKey !== null && surface.ownerSessionSafeKey === safeSessionKey) {
      return true;
    }
    return false;
  }

  private isSurfaceBelongingToActiveSession(
    paneKey: BrowserSurfaceKey,
    surface?: BrowserSurface,
  ): boolean {
    const surfaceSessionKey =
      parseBrowserSurfaceKey(paneKey)?.sessionKey ?? surface?.ownerSessionSafeKey ?? null;
    if (surfaceSessionKey === null) {
      // 旧格式表面键（无会话命名空间且未绑定 ownerSessionId）向下兼容视为当前活跃。
      return true;
    }
    return this.activeSessionSafeKey !== null && surfaceSessionKey === this.activeSessionSafeKey;
  }

  private syncEffectiveDofOverlay(paneKey: BrowserSurfaceKey, surface: BrowserSurface): void {
    const desired = surface.desiredDofMode;
    const canShow =
      desired !== 'idle' &&
      !this.occludedPanes.has(paneKey) &&
      surface.hostKind === 'main' &&
      Boolean(surface.window && !surface.window.isDestroyed()) &&
      this.isSurfaceBelongingToActiveSession(paneKey, surface);

    if (!canShow || !surface.window) {
      this.dofOverlays.dispose(paneKey);
      return;
    }
    this.dofOverlays.setMode(
      paneKey,
      surface.window,
      desired,
      surface.bounds,
      false,
      surface.view.webContents,
      surface.cornerRadiusPx,
    );
  }

  private applySurfaceBorderRadius(
    surface: BrowserSurface,
    nextRadius: number,
    force = false,
  ): void {
    const normalized = Math.max(0, Math.min(48, Math.round(nextRadius)));
    if (!force && surface.cornerRadiusPx === normalized) return;
    surface.cornerRadiusPx = normalized;
    const viewWithRadius = surface.view as WebContentsView & {
      setBorderRadius?: (radius: number) => void;
    };
    if (typeof viewWithRadius.setBorderRadius === 'function') {
      viewWithRadius.setBorderRadius(normalized);
    }
  }

  private ensureOffscreenHost(): OffscreenSurfaceHost | null {
    if (this.offscreenHost && !this.offscreenHost.isDestroyed()) {
      return this.offscreenHost;
    }
    const factory = this.host.createOffscreenHost ?? electronHost.createOffscreenHost;
    const created = factory ? factory() : null;
    this.offscreenHost = created ?? null;
    return this.offscreenHost;
  }

  private disposeOffscreenHostIfUnused(): void {
    if (!this.offscreenHost) return;
    for (const surface of this.surfaces.values()) {
      if (surface.hostKind === 'offscreen') return;
    }
    if (!this.offscreenHost.isDestroyed()) {
      this.offscreenHost.destroy();
    }
    this.offscreenHost = null;
  }

  private attachViewToOffscreenHost(
    surface: BrowserSurface,
    bounds?: BrowserViewportBounds,
  ): void {
    this.clearPendingFreeze(surface);
    const contents = surface.view.webContents;
    if (typeof contents.setBackgroundThrottling === 'function') {
      contents.setBackgroundThrottling(false);
    }
    const offscreen = this.ensureOffscreenHost();
    if (!offscreen) {
      surface.view.setVisible(false);
      return;
    }
    if (surface.hostKind === 'main' && surface.window && !surface.window.isDestroyed()) {
      surface.window.contentView.removeChildView(surface.view);
    }
    if (surface.hostKind !== 'offscreen') {
      offscreen.contentView.addChildView(surface.view);
      surface.hostKind = 'offscreen';
    }
    const width = Math.max(1, bounds?.width ?? surface.bounds?.width ?? DEFAULT_OFFSCREEN_VIEWPORT_WIDTH);
    const height = Math.max(
      1,
      bounds?.height ?? surface.bounds?.height ?? DEFAULT_OFFSCREEN_VIEWPORT_HEIGHT,
    );
    surface.view.setBounds({ x: 0, y: 0, width, height });
    surface.view.setVisible(true);
  }

  private attachViewToMainWindow(surface: BrowserSurface): void {
    const targetWindow = this.getWindow() ?? surface.window;
    if (!targetWindow || targetWindow.isDestroyed()) return;
    if (surface.hostKind === 'offscreen') {
      if (this.offscreenHost && !this.offscreenHost.isDestroyed()) {
        this.offscreenHost.contentView.removeChildView(surface.view);
      }
      targetWindow.contentView.addChildView(surface.view);
      surface.window = targetWindow;
      surface.hostKind = 'main';
      this.applySurfaceBorderRadius(surface, surface.cornerRadiusPx, true);
      this.disposeOffscreenHostIfUnused();
      return;
    }
    if (surface.window !== targetWindow) {
      if (surface.window && !surface.window.isDestroyed()) {
        surface.window.contentView.removeChildView(surface.view);
      }
      targetWindow.contentView.addChildView(surface.view);
      surface.window = targetWindow;
      this.applySurfaceBorderRadius(surface, surface.cornerRadiusPx, true);
    }
  }

  private evictOldestHiddenIfNeeded(): void {
    if (this.surfaces.size < MAX_BROWSER_SURFACES) return;
    // 优先级 1：非当前活跃会话且空闲（!isSurfaceBusy）的最久未使用手动表面。
    for (const [candidateKey, surface] of this.surfaces.entries()) {
      if (this.hooks.isSurfaceBusy?.(candidateKey)) continue;
      if (!this.isSurfaceBelongingToActiveSession(candidateKey, surface)) {
        this.disposeView(candidateKey, 'lru');
        if (this.surfaces.size < MAX_BROWSER_SURFACES) return;
      }
    }
    // 优先级 2：当前活跃会话中被遮挡/非当前活跃且空闲的手动表面。
    for (const candidateKey of this.surfaces.keys()) {
      if (this.hooks.isSurfaceBusy?.(candidateKey)) continue;
      if (this.occludedPanes.has(candidateKey)) {
        this.disposeView(candidateKey, 'lru');
        if (this.surfaces.size < MAX_BROWSER_SURFACES) return;
      }
    }
    // 优先级 2b：当前活跃会话中其余空闲非受控表面。
    for (const candidateKey of this.surfaces.keys()) {
      if (this.hooks.isSurfaceBusy?.(candidateKey)) continue;
      this.disposeView(candidateKey, 'lru');
      if (this.surfaces.size < MAX_BROWSER_SURFACES) return;
    }
    // 优先级 3：16 槽全忙时严禁驱逐受控表面，抛出结构化容量超限错误。
    if (this.surfaces.size >= MAX_BROWSER_SURFACES) {
      throw new Error(
        tMain('notifications:shell.browserErrors.capacityExceeded', { max: MAX_BROWSER_SURFACES }),
      );
    }
  }

  private installSurfaceContextMenu(
    surface: BrowserSurface,
    contents: Electron.WebContents,
  ): () => void {
    return this.host.installContextMenu({
      window: contents,
      showInspectElement: true,
      shouldShowMenu: () => !this.hooks.isSurfaceControlled?.(surface.key),
      labels: {
        cut: tMain('notifications:shell.contextMenu.cut'),
        copy: tMain('notifications:shell.contextMenu.copy'),
        paste: tMain('notifications:shell.contextMenu.paste'),
        selectAll: tMain('notifications:shell.contextMenu.selectAll'),
        copyLink: tMain('notifications:shell.contextMenu.copyLink'),
        inspect: tMain('notifications:shell.contextMenu.inspect'),
      },
      menu: (actions, params) => [
        actions.cut(),
        actions.copy(),
        actions.paste(),
        actions.selectAll(),
        ...(allowedUrl(params.linkURL) ? [actions.copyLink()] : []),
        {
          ...actions.inspect(),
          click: () => {
            this.openDevTools(surface.key);
            contents.inspectElement(params.x, params.y);
          },
        },
      ],
    });
  }

  private createSurface(
    paneKey: BrowserSurfaceKey,
    partition = 'persist:verdor-preview',
    options?: {
      readonly hiddenOffscreen?: boolean;
      readonly ownerSessionId?: string;
      readonly ownerSessionSafeKey?: string | null;
      readonly isolatedSessionId?: string;
      readonly initialBounds?: BrowserViewportBounds;
    },
  ): BrowserSurface {
    const hiddenOffscreen = Boolean(options?.hiddenOffscreen);
    const window = this.getWindow();
    if (!hiddenOffscreen && (!window || window.isDestroyed())) {
      throw new Error(tMain('notifications:shell.browserErrors.mainWindowRequired'));
    }
    this.evictOldestHiddenIfNeeded();

    const webPreferences: WebContentsViewConstructorOptions['webPreferences'] = {
      partition,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      ...(hiddenOffscreen ? { backgroundThrottling: false } : {}),
    };
    this.registerPartitionWithProxyManager(partition);
    if (options?.initialBounds) {
      validateBounds(options.initialBounds);
    }
    const view = this.host.createView({ webPreferences });
    const initialCornerRadius = options?.initialBounds?.cornerRadiusPx ?? DEFAULT_BROWSER_CORNER_RADIUS_PX;
    // 默认 8px 同心圆角对齐 BrowserDepthFrame（p-1 + rounded-lg），同时支持经 cornerRadiusPx（0..48）动态覆盖。
    const viewWithRadius = view as WebContentsView & { setBorderRadius?: (radius: number) => void };
    if (typeof viewWithRadius.setBorderRadius === 'function') {
      viewWithRadius.setBorderRadius(initialCornerRadius);
    }
    const contents = view.webContents;
    const parsedSessionKey = parseBrowserSurfaceKey(paneKey)?.sessionKey ?? null;
    const initialBounds = options?.initialBounds
      ? computeInsetBrowserBounds(options.initialBounds, options.initialBounds.insetPx ?? 0)
      : hiddenOffscreen
        ? {
            x: 0,
            y: 0,
            width: DEFAULT_OFFSCREEN_VIEWPORT_WIDTH,
            height: DEFAULT_OFFSCREEN_VIEWPORT_HEIGHT,
          }
        : undefined;
    const surface: BrowserSurface = {
      key: paneKey,
      window: window && !window.isDestroyed() ? window : null,
      view,
      hostKind: 'main',
      ownerSessionId: options?.ownerSessionId,
      ownerSessionSafeKey: options?.ownerSessionSafeKey ?? parsedSessionKey,
      isolatedSessionId: options?.isolatedSessionId,
      desiredDofMode: 'idle',
      cornerRadiusPx: initialCornerRadius,
      lastActiveAt: Date.now(),
      bounds: initialBounds,
      consoleIssues: [],
      faviconFetchSeq: 0,
      disposeMenu: () => undefined,
    };
    surface.disposeMenu = this.installSurfaceContextMenu(surface, contents);
    this.surfaces.set(paneKey, surface);

    const emit = () => {
      const currentKey = surface.key;
      if (this.surfaces.get(currentKey) !== surface || contents.isDestroyed()) return;
      this.onNavigationState({
        paneKey: currentKey,
        url: contents.getURL(),
        title: contents.getTitle(),
        ...(surface.faviconUrl ? { faviconUrl: surface.faviconUrl } : {}),
        isLoading: contents.isLoading(),
        canGoBack: contents.navigationHistory.canGoBack(),
        canGoForward: contents.navigationHistory.canGoForward(),
        lastError: surface.lastError,
        recentConsoleErrors: [...surface.consoleIssues],
      });
    };
    const guardNavigation = (
      event: { url: string; isMainFrame: boolean; preventDefault(): void },
      isRedirect: boolean,
    ) => {
      try {
        const safeUrl = validateAllowedBrowserUrl(event.url);
        const currentKey = surface.key;
        if (
          event.isMainFrame &&
          this.hooks.isSurfaceControlled?.(currentKey) &&
          this.hooks.isControlledNavigationAllowed &&
          !this.hooks.isControlledNavigationAllowed(currentKey, safeUrl, { isRedirect })
        ) {
          event.preventDefault();
          surface.lastError = tMain('notifications:shell.browserErrors.externalNavBlocked', {
            host: new URL(safeUrl).host,
          });
          emit();
        }
      } catch (error) {
        event.preventDefault();
        if (event.isMainFrame && error instanceof Error) {
          surface.lastError = error.message;
          emit();
        }
      }
    };

    contents.on('will-frame-navigate', (ev) => guardNavigation(ev, false));
    contents.on('will-redirect', (ev) => guardNavigation(ev, true));
    contents.on('context-menu', (event) => {
      if (this.hooks.isSurfaceControlled?.(surface.key)) {
        event.preventDefault();
      }
    });
    contents.setWindowOpenHandler(({ url, disposition }) => {
      const currentKey = surface.key;
      // 智能体受控标签页严禁唤起外部系统应用（shell.openExternal）或逃逸至用户 Cookie 分区；
      // 仅当挂载了自动化控制器 onControlledWindowOpen 且目标域名通过受控导航守卫时，才在当前会话隔离内置浏览器创建新标签页（design/0090）。
      if (this.hooks.isSurfaceControlled?.(currentKey)) {
        const safeControlledUrl = allowedUrl(url);
        if (
          safeControlledUrl &&
          this.hooks.onControlledWindowOpen &&
          (!this.hooks.isControlledNavigationAllowed ||
            this.hooks.isControlledNavigationAllowed(currentKey, safeControlledUrl, {
              isRedirect: false,
            }))
        ) {
          this.hooks.onControlledWindowOpen(currentKey, safeControlledUrl, disposition);
        }
        return { action: 'deny' };
      }
      const safeUrl = allowedUrl(url);
      if (safeUrl) {
        // 鼠标中键（background-tab）、修饰键新标签（foreground-tab）与常规新标签页统一在内置浏览器新建 Tab，不再跳出外部浏览器。
        const shouldOpenInInternalTab =
          disposition === 'background-tab' ||
          disposition === 'foreground-tab' ||
          disposition === 'new-window';
        if (this.onOpenLinkInTab && shouldOpenInInternalTab) {
          this.onOpenLinkInTab({
            sourceSurfaceKey: currentKey,
            url: safeUrl,
            activate: disposition !== 'background-tab',
          });
          return { action: 'deny' };
        }
        void this.host.openExternal(safeUrl).catch((error: unknown) => {
          surface.lastError = tMain('notifications:shell.browserErrors.openExternalFailed', {
            detail: String(error),
          });
          emit();
        });
      }
      return { action: 'deny' };
    });

    contents.on('did-start-loading', () => {
      surface.lastError = undefined;
      emit();
    });
    contents.on('did-stop-loading', emit);
    contents.on('did-navigate', (_event, navUrl) => {
      const nextOrigin = extractOriginSafe(typeof navUrl === 'string' && navUrl ? navUrl : contents.getURL());
      if (!nextOrigin || nextOrigin !== surface.faviconOrigin) {
        surface.faviconFetchSeq += 1;
        surface.faviconUrl = undefined;
        surface.faviconSourceUrl = undefined;
        surface.faviconOrigin = nextOrigin;
      }
      emit();
    });
    contents.on('did-navigate-in-page', emit);
    contents.on('page-title-updated', emit);
    contents.on('page-favicon-updated', (_event, favicons) => {
      void this.handlePageFaviconUpdated(surface, contents, favicons, emit);
    });
    contents.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
      // Chromium 的 ERR_ABORTED 表示导航被替换或取消。
      if (!isMainFrame || code === -3) return;
      surface.lastError = description;
      emit();
    });
    contents.on('console-message', ({ level, message, sourceId, lineNumber }) => {
      if (level !== 'warning' && level !== 'error') return;
      surface.consoleIssues.push({ level, message, sourceId, line: lineNumber });
      if (surface.consoleIssues.length > 20) surface.consoleIssues.shift();
      emit();
    });

    if (typeof contents.once === 'function') {
      contents.once('destroyed', () => {
        this.cleanupDestroyedSurface(surface.key, surface);
      });
    } else {
      contents.on('destroyed', () => {
        this.cleanupDestroyedSurface(surface.key, surface);
      });
    }

    if (hiddenOffscreen) {
      // 离屏物化绝不挂载至主窗口，直接驻留专用不可见离屏宿主 BaseWindow 维持合成帧产出。
      this.occludedPanes.add(paneKey);
      this.attachViewToOffscreenHost(surface, initialBounds);
    } else if (window && !window.isDestroyed()) {
      view.setVisible(!this.occludedPanes.has(paneKey));
      window.contentView.addChildView(view);
      // 挂载至主窗口 contentView 后强制重申一次圆角（避免 macOS AppKit 在挂载前丢失 cornerRadius）。
      this.applySurfaceBorderRadius(surface, surface.cornerRadiusPx, true);
    }
    return surface;
  }

  private async handlePageFaviconUpdated(
    surface: BrowserSurface,
    contents: Electron.WebContents,
    favicons: readonly string[],
    emit: () => void,
  ): Promise<void> {
    const candidate = pickBestFaviconCandidate(favicons);
    if (!candidate) return;
    if (surface.faviconSourceUrl === candidate && surface.faviconUrl) return;

    const currentOrigin = extractOriginSafe(contents.getURL());
    const cached = this.getCachedFavicon(candidate);
    if (cached) {
      if (this.surfaces.get(surface.key) !== surface || contents.isDestroyed()) return;
      surface.faviconUrl = cached;
      surface.faviconSourceUrl = candidate;
      surface.faviconOrigin = currentOrigin;
      emit();
      return;
    }

    const seq = ++surface.faviconFetchSeq;
    const dataUrl = await resolveFaviconToDataUrl(contents, candidate);
    if (!dataUrl) return;
    if (
      this.surfaces.get(surface.key) !== surface ||
      contents.isDestroyed() ||
      surface.faviconFetchSeq !== seq
    ) {
      return;
    }
    this.setCachedFavicon(candidate, dataUrl);
    surface.faviconUrl = dataUrl;
    surface.faviconSourceUrl = candidate;
    surface.faviconOrigin = extractOriginSafe(contents.getURL()) ?? currentOrigin;
    emit();
  }

  private getCachedFavicon(sourceUrl: string): string | undefined {
    const hit = this.faviconCache.get(sourceUrl);
    if (!hit) return undefined;
    this.faviconCache.delete(sourceUrl);
    this.faviconCache.set(sourceUrl, hit);
    return hit;
  }

  private setCachedFavicon(sourceUrl: string, dataUrl: string): void {
    this.faviconCache.delete(sourceUrl);
    this.faviconCache.set(sourceUrl, dataUrl);
    if (this.faviconCache.size > MAX_FAVICON_CACHE_ENTRIES) {
      const oldestKey = this.faviconCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.faviconCache.delete(oldestKey);
      }
    }
  }
}

// ==============================
// 私有宿主装配与 IPC 载荷校验
// ==============================

interface BrowserSurface {
  key: BrowserSurfaceKey;
  window: BrowserWindow | null;
  readonly view: WebContentsView;
  hostKind: 'main' | 'offscreen';
  ownerSessionId?: string;
  ownerSessionSafeKey: string | null;
  isolatedSessionId?: string;
  desiredDofMode: InwardDofOverlayMode;
  cornerRadiusPx: number;
  lastActiveAt: number;
  readonly consoleIssues: BrowserConsoleIssue[];
  disposeMenu: () => void;
  bounds?: BrowserViewportBounds;
  snapshot?: Promise<BrowserOccludedResult>;
  pendingFreezeToken?: number;
  pendingFreezeTimer?: ReturnType<typeof setTimeout>;
  lastError?: string;
  faviconUrl?: string;
  faviconSourceUrl?: string;
  faviconOrigin?: string;
  faviconFetchSeq: number;
}

function encodeCapturedSnapshot(image: Electron.NativeImage): BrowserOccludedResult {
  if (!image || (typeof image.isEmpty === 'function' && image.isEmpty())) {
    return {};
  }
  if (typeof image.toJPEG === 'function') {
    const jpegBuffer = image.toJPEG(90);
    if (jpegBuffer && jpegBuffer.byteLength > 0) {
      return {
        snapshotBytes: new Uint8Array(
          jpegBuffer.buffer,
          jpegBuffer.byteOffset,
          jpegBuffer.byteLength,
        ),
        snapshotMimeType: 'image/jpeg',
      };
    }
  }
  if (typeof image.toDataURL === 'function') {
    const dataUrl = image.toDataURL();
    if (dataUrl) {
      return { snapshotDataUrl: dataUrl };
    }
  }
  return {};
}

const electronHost: BrowserSurfaceHost = {
  createView: (options) => new WebContentsView(options),
  openExternal: (url, options) => shell.openExternal(url, options),
  installContextMenu: contextMenu,
  createOffscreenHost: () => {
    if (typeof BaseWindow !== 'function') return null;
    const host = new BaseWindow({
      width: DEFAULT_OFFSCREEN_VIEWPORT_WIDTH,
      height: DEFAULT_OFFSCREEN_VIEWPORT_HEIGHT,
      show: true,
      opacity: 0,
      focusable: false,
      skipTaskbar: true,
      frame: false,
      hasShadow: false,
    });
    try {
      (host as unknown as { __verdorAuxiliary?: boolean }).__verdorAuxiliary = true;
    } catch {
      // 忽略只读宿主对象
    }
    if (typeof host.setIgnoreMouseEvents === 'function') {
      host.setIgnoreMouseEvents(true);
    }
    return host;
  },
};

function validatePaneKey(paneKey: BrowserSurfaceKey): void {
  if (typeof paneKey !== 'string' || !VALID_BROWSER_SURFACE_KEY_RE.test(paneKey)) {
    throw new Error(tMain('notifications:shell.browserErrors.invalidPaneKey'));
  }
}

function validateBounds(bounds: BrowserViewportBounds): void {
  if (!bounds || ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isSafeInteger)) {
    throw new Error(tMain('notifications:shell.browserErrors.invalidBounds'));
  }
  if (
    bounds.insetPx !== undefined &&
    (!Number.isSafeInteger(bounds.insetPx) || bounds.insetPx < 0 || bounds.insetPx > 32)
  ) {
    throw new Error(tMain('notifications:shell.browserErrors.invalidInsetPx'));
  }
  if (
    bounds.cornerRadiusPx !== undefined &&
    (!Number.isSafeInteger(bounds.cornerRadiusPx) ||
      bounds.cornerRadiusPx < 0 ||
      bounds.cornerRadiusPx > 48)
  ) {
    throw new Error(tMain('notifications:shell.browserErrors.invalidBounds'));
  }
}

function allowedUrl(raw: string): string | undefined {
  try {
    return validateAllowedBrowserUrl(raw);
  } catch {
    return undefined;
  }
}

function extractOriginSafe(rawUrl: string): string | undefined {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
    return parsed.origin;
  } catch {
    return undefined;
  }
}

function pickBestFaviconCandidate(favicons: readonly string[]): string | undefined {
  if (!Array.isArray(favicons) || favicons.length === 0) return undefined;
  let bestUrl: string | undefined;
  let bestScore = -1;
  for (const raw of favicons) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    const isHttp = lower.startsWith('http://') || lower.startsWith('https://');
    const isDataImg = lower.startsWith('data:image/');
    if (!isHttp && !isDataImg) continue;
    let score = 1;
    if (lower.includes('.svg') || lower.startsWith('data:image/svg+xml')) score = 4;
    else if (lower.includes('.png') || lower.startsWith('data:image/png')) score = 3;
    else if (lower.includes('.webp') || lower.startsWith('data:image/webp')) score = 2;
    if (score > bestScore) {
      bestScore = score;
      bestUrl = trimmed;
    }
  }
  return bestUrl;
}

function normalizeSvgBufferToDataUrl(buf: Buffer): string | undefined {
  if (buf.byteLength === 0 || buf.byteLength > MAX_FAVICON_SVG_BYTES) return undefined;
  const text = buf.toString('utf8').trim();
  const lower = text.toLowerCase();
  if (!lower.includes('<svg') || lower.includes('<script') || lower.includes('javascript:')) {
    return undefined;
  }
  if (/\son[a-z]+\s*=/i.test(text)) {
    return undefined;
  }
  const dataUrl = `data:image/svg+xml;base64,${buf.toString('base64')}`;
  return dataUrl.length <= MAX_FAVICON_DATA_URL_CHARS ? dataUrl : undefined;
}

function normalizeRasterBufferToDataUrl(buf: Buffer, contentType: string): string | undefined {
  if (buf.byteLength === 0 || buf.byteLength > MAX_FAVICON_FETCH_BYTES) return undefined;
  if (typeof nativeImage?.createFromBuffer === 'function') {
    try {
      let img = nativeImage.createFromBuffer(buf);
      if (!img.isEmpty()) {
        const size = img.getSize();
        const maxSide = Math.max(size.width, size.height);
        if (maxSide > 32 && size.width > 0 && size.height > 0) {
          const scale = 32 / maxSide;
          img = img.resize({
            width: Math.max(1, Math.round(size.width * scale)),
            height: Math.max(1, Math.round(size.height * scale)),
            quality: 'good',
          });
        }
        const pngBuf = img.toPNG();
        if (pngBuf && pngBuf.byteLength > 0) {
          const dataUrl = `data:image/png;base64,${pngBuf.toString('base64')}`;
          if (dataUrl.length <= MAX_FAVICON_DATA_URL_CHARS) return dataUrl;
        }
      }
    } catch {
      // 解码失败时回落至安全 MIME 兜底
    }
  }
  const normalizedMime = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (
    /^image\/(?:png|jpeg|jpg|webp|gif|x-icon|vnd\.microsoft\.icon)$/.test(normalizedMime) &&
    buf.byteLength <= 12 * 1024
  ) {
    const dataUrl = `data:${normalizedMime};base64,${buf.toString('base64')}`;
    return dataUrl.length <= MAX_FAVICON_DATA_URL_CHARS ? dataUrl : undefined;
  }
  return undefined;
}

function normalizeInlineFaviconDataUrl(raw: string): string | undefined {
  const match = /^data:(image\/[a-z0-9.+-]+)(;base64)?,(.*)$/i.exec(raw.trim());
  if (!match) return undefined;
  const mime = match[1].toLowerCase();
  const isBase64 = Boolean(match[2]);
  const payload = match[3] ?? '';
  let buf: Buffer;
  try {
    buf = isBase64
      ? Buffer.from(payload, 'base64')
      : Buffer.from(decodeURIComponent(payload), 'utf8');
  } catch {
    return undefined;
  }
  if (buf.byteLength === 0 || buf.byteLength > MAX_FAVICON_FETCH_BYTES) return undefined;
  if (mime === 'image/svg+xml') {
    return normalizeSvgBufferToDataUrl(buf);
  }
  return normalizeRasterBufferToDataUrl(buf, mime);
}

async function readResponseWithByteCap(
  response: Response,
  maxBytes: number,
): Promise<Buffer | undefined> {
  const contentLength = Number(response.headers?.get?.('content-length') ?? 0);
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return undefined;
  }
  const reader = response.body?.getReader?.();
  if (reader) {
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > maxBytes) {
          void reader.cancel().catch(() => {});
          return undefined;
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks);
  }
  if (typeof response.arrayBuffer === 'function') {
    const ab = await response.arrayBuffer();
    if (ab.byteLength > maxBytes) return undefined;
    return Buffer.from(ab);
  }
  return undefined;
}

async function resolveFaviconToDataUrl(
  contents: Electron.WebContents,
  candidate: string,
): Promise<string | undefined> {
  if (candidate.toLowerCase().startsWith('data:image/')) {
    return normalizeInlineFaviconDataUrl(candidate);
  }
  const safeUrl = allowedUrl(candidate);
  if (!safeUrl) return undefined;

  const sessionFetch =
    contents.session && typeof contents.session.fetch === 'function'
      ? (url: string, init?: RequestInit) => contents.session.fetch(url, init)
      : null;
  if (!sessionFetch) return undefined;

  const abort = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = setTimeout(() => abort?.abort(), FAVICON_FETCH_TIMEOUT_MS);
  try {
    const response = await sessionFetch(safeUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: abort?.signal,
    });
    if (!response || !response.ok) return undefined;
    const buf = await readResponseWithByteCap(response, MAX_FAVICON_FETCH_BYTES);
    if (!buf || buf.byteLength === 0) return undefined;
    const contentType = response.headers?.get?.('content-type') ?? '';
    const lowerType = contentType.toLowerCase();
    const looksSvg =
      lowerType.includes('image/svg+xml') ||
      safeUrl.toLowerCase().includes('.svg') ||
      buf.subarray(0, 64).toString('utf8').trimStart().toLowerCase().startsWith('<svg');
    if (looksSvg) {
      return normalizeSvgBufferToDataUrl(buf);
    }
    return normalizeRasterBufferToDataUrl(buf, contentType);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}
