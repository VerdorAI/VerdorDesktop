/**
 * `[Main]` 主窗口内嵌原生浏览器（`WebContentsView`）视图池、视口裁切与生命周期管理器。
 *
 * @remarks
 * 对应设计与规范见 `design/0013` 与 `spec/0004`。
 */

import { session, shell, WebContentsView, type BrowserWindow, type WebContentsViewConstructorOptions } from 'electron';
import contextMenu from 'electron-context-menu';
import type {
  BrowserConsoleIssue,
  BrowserNavigationState,
  BrowserOccludedResult,
  BrowserSurfaceKey,
  BrowserViewportBounds,
  DaemonBrowserCookieEntry,
} from '../../shared/types/browser';
import {
  NativeDofOverlayManager,
  type InwardDofOverlayMode,
} from './dof-overlay-injector';

// ==============================
// 导出宿主依赖与浏览器管理器
// ==============================

/** [Main] 原生视图、系统外链和上下文菜单的可替换宿主边界。 */
export interface BrowserSurfaceHost {
  createView(options: WebContentsViewConstructorOptions): WebContentsView;
  openExternal: typeof shell.openExternal;
  installContextMenu: typeof contextMenu;
}

/**
 * 校验并规范化浏览器导航地址。
 *
 * @throws Error 地址无效或协议超出 HTTP/HTTPS 白名单。
 */
export function validateAllowedBrowserUrl(raw: string): string {
  if (typeof raw !== 'string') throw new Error('浏览器地址必须为 HTTP 或 HTTPS URL');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('浏览器地址必须为有效的 HTTP 或 HTTPS URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`浏览器不允许使用 ${url.protocol} 协议，仅支持 HTTP 和 HTTPS`);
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
  isControlledNavigationAllowed?: (paneKey: BrowserSurfaceKey, targetUrl: string) => boolean;
  /** 当表面被销毁或驱逐时通知自动化控制器撤销绑定并解绑调试通道。 */
  onSurfaceDisposed?: (paneKey: BrowserSurfaceKey) => void;
}

const MAX_BROWSER_SURFACES = 16;

/** [Main] 托管主窗口内嵌浏览器多标签预览表面及其 Chromium 导航、折叠保活、遮挡与资源生命周期。 */
export class BrowserSurfaceManager {
  private readonly surfaces = new Map<BrowserSurfaceKey, BrowserSurface>();
  private readonly occludedPanes = new Set<BrowserSurfaceKey>();
  private readonly dofOverlays = new NativeDofOverlayManager();
  private cookieChangeTimer: ReturnType<typeof setTimeout> | null = null;
  private disposeCookieWatcher: (() => void) | null = null;
  private hooks: BrowserSurfaceManagerHooks = {};

  constructor(
    private readonly getWindow: () => BrowserWindow | null,
    private readonly onNavigationState: (state: BrowserNavigationState) => void,
    private readonly host: BrowserSurfaceHost = electronHost,
    private readonly onCookiesChanged?: () => void,
    hooks?: BrowserSurfaceManagerHooks,
  ) {
    if (hooks) this.hooks = hooks;
    this.installCookieChangeWatcher();
  }

  /** 动态挂载自动化控制器的生命周期与租约钩子。 */
  public setHooks(hooks: BrowserSurfaceManagerHooks): void {
    this.hooks = hooks;
  }

  /** 返回指定表面关联的原生 WebContents（不存在或已销毁时返回 `null`）。 */
  public getWebContents(paneKey: BrowserSurfaceKey): Electron.WebContents | null {
    const surface = this.surfaces.get(paneKey);
    if (!surface || surface.view.webContents.isDestroyed()) return null;
    return surface.view.webContents;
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

  /** 同步指定表面的穿透式向内光学景深光幕模式（覆盖包含原生滚动条在内的完整视图区域）。 */
  public setSurfaceDofMode(paneKey: BrowserSurfaceKey, mode: InwardDofOverlayMode): void {
    const surface = this.surfaces.get(paneKey);
    if (!surface || surface.view.webContents.isDestroyed()) {
      this.dofOverlays.dispose(paneKey);
      return;
    }
    this.dofOverlays.setMode(
      paneKey,
      surface.window,
      mode,
      surface.bounds,
      this.occludedPanes.has(paneKey),
    );
  }

  /** 判断指定表面是否处于实机可视化节律模式（虚拟鼠标滑行、流式打字与截图海浪动效）。 */
  public isSurfaceVisualPacingEnabled(paneKey: BrowserSurfaceKey): boolean {
    return this.dofOverlays.isVisualPacingActive(paneKey);
  }

  /** 驱动虚拟 AI 鼠标沿自然弧线飞向指定坐标，并返回飞行时长（毫秒）供控制器等待到位后点击。 */
  public moveVirtualCursor(
    paneKey: BrowserSurfaceKey,
    x: number,
    y: number,
  ): { fromX: number; fromY: number; durationMs: number } {
    return this.dofOverlays.moveVirtualCursor(paneKey, x, y);
  }

  /** 在虚拟 AI 鼠标落点播放按下弹起与水波涟漪反馈。 */
  public pulseVirtualCursorClick(paneKey: BrowserSurfaceKey, x: number, y: number): void {
    this.dofOverlays.pulseVirtualCursorClick(paneKey, x, y);
  }

  /** 隐藏虚拟 AI 鼠标。 */
  public hideVirtualCursor(paneKey: BrowserSurfaceKey): void {
    this.dofOverlays.hideVirtualCursor(paneKey);
  }

  /** 触发截图液态海浪光波扫屏与四边边框高光浪涌。 */
  public triggerScreenshotWave(paneKey: BrowserSurfaceKey): void {
    this.dofOverlays.triggerScanWave(paneKey);
  }

  /**
   * 为智能体新建会话专属的隔离非持久化表面（`verdor-ai:<sessionId>`，不与用户手工登录分区混用）。
   */
  public ensureIsolatedSurface(
    paneKey: BrowserSurfaceKey,
    sessionId: string,
    bounds?: BrowserViewportBounds,
  ): Electron.WebContents {
    validatePaneKey(paneKey);
    const existing = this.surfaces.get(paneKey);
    if (existing && !existing.view.webContents.isDestroyed()) {
      this.touchSurface(paneKey, existing);
      if (bounds) this.syncBounds(paneKey, bounds);
      return existing.view.webContents;
    }
    const safeSession = sessionId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'session';
    const surface = this.createSurface(paneKey, `verdor-ai-${safeSession}`);
    if (bounds) this.syncBounds(paneKey, bounds);
    return surface.view.webContents;
  }

  private static readonly NAVIGATE_TIMEOUT_MS = 30_000;
  private static readonly CAPTURE_TIMEOUT_MS = 5_000;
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
    const surface = this.surfaces.get(paneKey) ?? this.createSurface(paneKey);
    this.touchSurface(paneKey, surface);
    this.syncBounds(paneKey, bounds);
    await BrowserSurfaceManager.withTimeout(
      surface.view.webContents.loadURL(url),
      BrowserSurfaceManager.NAVIGATE_TIMEOUT_MS,
      '页面加载等待超时',
    );
  }

  /** 存在上一条记录时沿 Chromium 历史栈后退。 */
  public goBack(paneKey: BrowserSurfaceKey): void {
    const history = this.getSurface(paneKey)?.view.webContents.navigationHistory;
    if (history?.canGoBack()) history.goBack();
  }

  /** 存在下一条记录时沿 Chromium 历史栈前进。 */
  public goForward(paneKey: BrowserSurfaceKey): void {
    const history = this.getSurface(paneKey)?.view.webContents.navigationHistory;
    if (history?.canGoForward()) history.goForward();
  }

  /** 刷新指定表面的当前页面。 */
  public reload(paneKey: BrowserSurfaceKey): void {
    this.getSurface(paneKey)?.view.webContents.reload();
  }

  /** 以独立窗口打开指定表面的 Chromium DevTools。 */
  public openDevTools(paneKey: BrowserSurfaceKey): void {
    this.getSurface(paneKey)?.view.webContents.openDevTools({ mode: 'detach' });
  }

  /** 记录内缩边界，遮挡或折叠保活期间延后至恢复可见时应用。 */
  public syncBounds(paneKey: BrowserSurfaceKey, bounds: BrowserViewportBounds): void {
    const surface = this.getSurface(paneKey);
    validateBounds(bounds);
    if (!surface) return;

    const insetPx = bounds.insetPx ?? 8;
    surface.bounds = computeInsetBrowserBounds(bounds, insetPx);
    if (!this.occludedPanes.has(paneKey)) surface.view.setBounds(surface.bounds);
    this.dofOverlays.syncBounds(paneKey, surface.bounds);
  }

  /**
   * 冻结原生视图并返回末帧，或恢复视图至最近同步的边界。
   *
   * @remarks 截图失败时仍保持隐藏，过期截图在恢复或销毁后直接丢弃；隐藏期间完整保留页面实例与滚动状态。
   */
  public async setOccluded(paneKey: BrowserSurfaceKey, occluded: boolean): Promise<BrowserOccludedResult> {
    const surface = this.getSurface(paneKey);
    if (typeof occluded !== 'boolean') throw new Error('浏览器遮挡状态必须为布尔值');

    if (!occluded) {
      this.occludedPanes.delete(paneKey);
      if (surface) {
        this.touchSurface(paneKey, surface);
        surface.snapshot = undefined;
        if (surface.bounds) surface.view.setBounds(surface.bounds);
        surface.view.setVisible(true);
        this.dofOverlays.setOccluded(paneKey, false);
      }
      return {};
    }

    this.occludedPanes.add(paneKey);
    this.dofOverlays.setOccluded(paneKey, true);
    if (!surface) return {};
    if (!surface.snapshot) {
      surface.snapshot = BrowserSurfaceManager.withTimeout(
        surface.view.webContents.capturePage(undefined, { stayHidden: true }),
        BrowserSurfaceManager.CAPTURE_TIMEOUT_MS,
        '页面截图超时',
      ).then(
        (image) => image.isEmpty() ? {} : { snapshotDataUrl: image.toDataURL() },
        () => ({}),
      );
      surface.view.setVisible(false);
    }

    const snapshot = surface.snapshot;
    const result = await snapshot;
    return this.surfaces.get(paneKey) === surface && surface.snapshot === snapshot ? result : {};
  }

  /** 移除表面视图、卸载菜单并关闭对应 WebContents，重复调用安全。 */
  public disposeView(paneKey: BrowserSurfaceKey): void {
    const surface = this.getSurface(paneKey);
    this.occludedPanes.delete(paneKey);
    this.dofOverlays.dispose(paneKey);
    if (!surface) return;

    this.surfaces.delete(paneKey);
    this.hooks.onSurfaceDisposed?.(paneKey);
    if (!surface.window.isDestroyed()) surface.window.contentView.removeChildView(surface.view);
    surface.disposeMenu();
    const contents = surface.view.webContents;
    if (!contents.isDestroyed()) contents.close({ waitForBeforeUnload: false });
  }

  /** 回收全部表面并注销 Cookie 变更监听器，供主窗口关闭和应用退出时调用。 */
  public disposeAll(): void {
    for (const paneKey of [...this.surfaces.keys()]) this.disposeView(paneKey);
    this.dofOverlays.disposeAll();
    this.occludedPanes.clear();
    if (this.cookieChangeTimer !== null) {
      clearTimeout(this.cookieChangeTimer);
      this.cookieChangeTimer = null;
    }
    this.disposeCookieWatcher?.();
    this.disposeCookieWatcher = null;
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
      '导出旧版浏览器 Cookie 超时',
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

  // ==============================
  // 私有视图装配与事件守卫
  // ==============================

  private getSurface(paneKey: BrowserSurfaceKey): BrowserSurface | undefined {
    validatePaneKey(paneKey);
    return this.surfaces.get(paneKey);
  }

  private touchSurface(paneKey: BrowserSurfaceKey, surface: BrowserSurface): void {
    this.surfaces.delete(paneKey);
    this.surfaces.set(paneKey, surface);
  }

  private evictOldestHiddenIfNeeded(): void {
    if (this.surfaces.size < MAX_BROWSER_SURFACES) return;
    for (const candidateKey of this.surfaces.keys()) {
      if (this.hooks.isSurfaceBusy?.(candidateKey)) continue;
      if (this.occludedPanes.has(candidateKey)) {
        this.disposeView(candidateKey);
        if (this.surfaces.size < MAX_BROWSER_SURFACES) return;
      }
    }
    for (const candidateKey of this.surfaces.keys()) {
      if (this.hooks.isSurfaceBusy?.(candidateKey)) continue;
      this.disposeView(candidateKey);
      if (this.surfaces.size < MAX_BROWSER_SURFACES) return;
    }
    if (this.surfaces.size >= MAX_BROWSER_SURFACES) {
      throw new Error('SURFACE_CAPACITY_EXCEEDED: 浏览器标签页数量已达 16 个上限，请先关闭部分标签页');
    }
  }

  private createSurface(
    paneKey: BrowserSurfaceKey,
    partition = 'persist:verdor-preview',
  ): BrowserSurface {
    const window = this.getWindow();
    if (!window || window.isDestroyed()) throw new Error('浏览器预览需要可用的主窗口');
    this.evictOldestHiddenIfNeeded();

    const view = this.host.createView({
      webPreferences: {
        partition,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
      },
    });
    // 与渲染层 rounded-lg（8px）圆角容器精确对齐，避免原生视图直角刺破边框与内向景深光幕。
    const viewWithRadius = view as WebContentsView & { setBorderRadius?: (radius: number) => void };
    if (typeof viewWithRadius.setBorderRadius === 'function') {
      viewWithRadius.setBorderRadius(8);
    }
    const contents = view.webContents;
    const surface: BrowserSurface = {
      window,
      view,
      consoleIssues: [],
      disposeMenu: this.host.installContextMenu({
        window: contents,
        showInspectElement: true,
        menu: (actions, params) => [
          actions.cut(),
          actions.copy(),
          actions.paste(),
          actions.selectAll(),
          ...(allowedUrl(params.linkURL) ? [actions.copyLink()] : []),
          {
            ...actions.inspect(),
            click: () => {
              this.openDevTools(paneKey);
              contents.inspectElement(params.x, params.y);
            },
          },
        ],
      }),
    };
    this.surfaces.set(paneKey, surface);

    const emit = () => {
      if (this.surfaces.get(paneKey) !== surface || contents.isDestroyed()) return;
      this.onNavigationState({
        paneKey,
        url: contents.getURL(),
        title: contents.getTitle(),
        isLoading: contents.isLoading(),
        canGoBack: contents.navigationHistory.canGoBack(),
        canGoForward: contents.navigationHistory.canGoForward(),
        lastError: surface.lastError,
        recentConsoleErrors: [...surface.consoleIssues],
      });
    };
    const guardNavigation = (event: { url: string; isMainFrame: boolean; preventDefault(): void }) => {
      try {
        const safeUrl = validateAllowedBrowserUrl(event.url);
        if (
          event.isMainFrame &&
          this.hooks.isSurfaceControlled?.(paneKey) &&
          this.hooks.isControlledNavigationAllowed &&
          !this.hooks.isControlledNavigationAllowed(paneKey, safeUrl)
        ) {
          event.preventDefault();
          surface.lastError = `EXTERNAL_NAVIGATION_BLOCKED: 已拦截受控页跳转到未授权外部地址 ${new URL(safeUrl).host}`;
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

    contents.on('will-frame-navigate', guardNavigation);
    contents.on('will-redirect', guardNavigation);
    contents.setWindowOpenHandler(({ url }) => {
      // 智能体受控标签页禁止弹窗静默唤起外部系统应用，防止钓鱼页面逃逸。
      if (this.hooks.isSurfaceControlled?.(paneKey)) {
        return { action: 'deny' };
      }
      const safeUrl = allowedUrl(url);
      if (safeUrl) {
        void this.host.openExternal(safeUrl).catch((error: unknown) => {
          surface.lastError = `无法打开外部链接：${String(error)}`;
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
    contents.on('did-navigate', emit);
    contents.on('did-navigate-in-page', emit);
    contents.on('page-title-updated', emit);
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

    view.setVisible(!this.occludedPanes.has(paneKey));
    window.contentView.addChildView(view);
    return surface;
  }
}

// ==============================
// 私有宿主装配与 IPC 载荷校验
// ==============================

interface BrowserSurface {
  readonly window: BrowserWindow;
  readonly view: WebContentsView;
  readonly consoleIssues: BrowserConsoleIssue[];
  readonly disposeMenu: () => void;
  bounds?: BrowserViewportBounds;
  snapshot?: Promise<BrowserOccludedResult>;
  lastError?: string;
}

const electronHost: BrowserSurfaceHost = {
  createView: (options) => new WebContentsView(options),
  openExternal: (url, options) => shell.openExternal(url, options),
  installContextMenu: contextMenu,
};

const VALID_SURFACE_KEY_RE = /^pane-[01](::[a-zA-Z0-9_-]{1,64})?$/;

function validatePaneKey(paneKey: BrowserSurfaceKey): void {
  if (typeof paneKey !== 'string' || !VALID_SURFACE_KEY_RE.test(paneKey)) {
    throw new Error('无效的浏览器预览槽位');
  }
}

function validateBounds(bounds: BrowserViewportBounds): void {
  if (!bounds || ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isSafeInteger)) {
    throw new Error('浏览器视图边界必须为像素整数');
  }
  if (
    bounds.insetPx !== undefined &&
    (!Number.isSafeInteger(bounds.insetPx) || bounds.insetPx < 0 || bounds.insetPx > 32)
  ) {
    throw new Error('浏览器视口内缩像素必须在 0 到 32 之间');
  }
}

function allowedUrl(raw: string): string | undefined {
  try {
    return validateAllowedBrowserUrl(raw);
  } catch {
    return undefined;
  }
}
