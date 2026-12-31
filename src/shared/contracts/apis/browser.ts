/**
 * `[Shared]` Electron 原生内嵌浏览器（`WebContentsView`）跨进程桥接接口契约（`design/0013`）。
 *
 * @remarks
 * 本模块运行于 `[Shared]` 共享层，严禁引入 Electron/Node/DOM 运行时。
 * Electron 预加载脚本在 `window.verdor.browser` 暴露该接口；纯静态 Web 运行时省略此属性。
 */

import type {
  BrowserControlStateEvent,
  BrowserElementAnnotation,
  BrowserNavigationState,
  BrowserOccludedOptions,
  BrowserOccludedResult,
  BrowserOpenLinkInTabEvent,
  BrowserSessionTabSummary,
  BrowserSurfaceDisposedEvent,
  BrowserSurfaceKey,
  BrowserTabControlAction,
  BrowserTabMaterializeEvent,
  BrowserViewportBounds,
  DaemonBrowserCookieEntry,
  OverlayPortalBounds,
  OverlayPortalSyncResult,
} from '../../types/browser';

// ==============================
// 原生内嵌浏览器桥接接口契约
// ==============================

/**
 * Electron 主进程 `BrowserSurfaceManager` 暴露给渲染层的白名单桥接接口。
 */
export interface DesktopBrowserBridge {
  /** 在指定分栏或标签页加载或导航至受白名单保护的 `http:` / `https:` URL 并同步边界。 */
  navigate(paneKey: BrowserSurfaceKey, url: string, bounds: BrowserViewportBounds): Promise<void>;

  /** 令指定浏览器表面后退至上一历史记录。 */
  goBack(paneKey: BrowserSurfaceKey): Promise<void>;

  /** 令指定浏览器表面前进至下一历史记录。 */
  goForward(paneKey: BrowserSurfaceKey): Promise<void>;

  /** 刷新指定浏览器表面当前页面。 */
  reload(paneKey: BrowserSurfaceKey): Promise<void>;

  /** 唤起独立分离窗口的 Chromium 原生 DevTools（`openDevTools({ mode: 'detach' })`）。 */
  openDevTools(paneKey: BrowserSurfaceKey): Promise<void>;

  /** 同步指定原生 `WebContentsView` 在主窗口客户区中的位置与尺寸。 */
  syncBounds(paneKey: BrowserSurfaceKey, bounds: BrowserViewportBounds): Promise<void>;

  /**
   * 通知主进程当前浏览器视图进入或解除遮挡/折叠隐藏态。
   *
   * @remarks
   * - `occluded === true` 时截取当前页末帧（优先 JPEG 二进制，兼容 PNG Data URL）；
   *   若传入 `options.deferHide === true`，主进程先保持原生视图可见直至渲染层落屏后调用 {@link commitOccludedHidden}；
   * - `occluded === false` 时恢复原生视图显示，可选携带 `options.bounds` 单跳同步最新边界。
   */
  setOccluded(
    paneKey: BrowserSurfaceKey,
    occluded: boolean,
    options?: BrowserOccludedOptions,
  ): Promise<BrowserOccludedResult>;

  /**
   * 两阶段双缓冲冻结落屏确认：渲染层在快照 `<img>` 解码绘制完成后按令牌通知主进程安全隐藏原生 `WebContentsView`。
   */
  commitOccludedHidden?(paneKey: BrowserSurfaceKey, freezeToken: number): Promise<void>;

  /**
   * 单跳原子同步最新视口边界并恢复原生 `WebContentsView` 可见（合并 `syncBounds` + `setOccluded(false)`）。
   * 若目标表面已被主进程空闲/LRU 回收，返回 `{ surfaceMissing: true }` 提示渲染层按需重载。
   */
  revealSurface?(
    paneKey: BrowserSurfaceKey,
    bounds: BrowserViewportBounds,
  ): Promise<BrowserOccludedResult | void>;

  /**
   * 同步同进程透明子窗口 Portal（`verdor-overlay-portal`）相对主窗口客户区的矩形边界并以非激活态展示。
   */
  syncOverlayPortal?(bounds: OverlayPortalBounds): Promise<OverlayPortalSyncResult>;

  /**
   * 隐藏同进程透明子窗口 Portal（不销毁实例，保留预热状态供下次 0ms 复用）。
   */
  hideOverlayPortal?(): Promise<void>;

  /**
   * 同步内置浏览器悬浮控制条专用透明子窗口（`verdor-browser-pill-portal`）边界并以非激活态展示。
   */
  syncBrowserPillPortal?(bounds: OverlayPortalBounds): Promise<OverlayPortalSyncResult>;

  /**
   * 隐藏内置浏览器悬浮控制条专用透明子窗口。
   */
  hideBrowserPillPortal?(): Promise<void>;

  /**
   * 将指定会话当前已打开的全部浏览器标签页摘要同步至主进程，供智能体自动列举并按需控制。
   */
  syncSessionTabs?(sessionId: string, tabs: readonly BrowserSessionTabSummary[]): Promise<void>;

  /** 销毁指定分栏或标签页的 `WebContentsView` 实例并释放 Chromium 渲染资源。 */
  disposeView(paneKey: BrowserSurfaceKey): Promise<void>;

  /** 订阅主进程广播的浏览器导航与控制台报错状态快照，返回幂等注销函数。 */
  onNavigationState(cb: (state: BrowserNavigationState) => void): () => void;

  /** 订阅主进程原生浏览器表面被驱逐/销毁通知，供渲染层同步失效保活索引防切回白屏（`BUG 0201 / 0163`）。 */
  onSurfaceDisposed?(cb: (event: BrowserSurfaceDisposedEvent) => void): () => void;

  /** 导出 Electron `persist:verdor-preview` 分区全部 HTTP/HTTPS Cookie，供实时同步至 Daemon 统一 Cookie Store。 */
  exportLegacyCookies?(): Promise<DaemonBrowserCookieEntry[]>;

  /** 清理 Electron `persist:verdor-preview` 分区 Cookie（按需清空站点登录态）。 */
  clearLegacyCookies?(): Promise<void>;

  /** 订阅 Electron 原生浏览器 `persist:verdor-preview` 分区 Cookie 变更通知，返回幂等注销函数。 */
  onCookiesChanged?(cb: () => void): () => void;

  /** 对指定浏览器标签页执行移交、暂停、恢复或收回控制权动作（design/0061）。 */
  setTabControlState?(
    surfaceKey: BrowserSurfaceKey,
    action: BrowserTabControlAction,
    sessionId?: string,
  ): Promise<BrowserControlStateEvent>;

  /** 开启或关闭指定页面的独立用户授权元素圈选标注模式（`AnnotationOnly`）。 */
  setAnnotationMode?(surfaceKey: BrowserSurfaceKey, enabled: boolean): Promise<void>;

  /** 渲染层完成受控标签页物化与边界测量后向主进程回执可用视口矩形。 */
  ackTabMaterialized?(
    requestId: string,
    surfaceKey: BrowserSurfaceKey,
    bounds: BrowserViewportBounds,
  ): Promise<void>;

  /** 向主进程上报当前渲染层活跃会话 ID，供 Browser Use 多端仲裁参考。 */
  reportActiveSession?(sessionId: string): Promise<void>;

  /** 通知主进程当前主窗口正在查看的会话 ID（`null` 表示欢迎页），驱动前台/后台物化分流与景深覆层归属校验。 */
  setActiveSession?(sessionId: string | null): Promise<void>;

  /** 切离会话时批量隐藏该会话下全部未销毁的原生浏览器视图并撤除景深覆层（绝不销毁页面与调试器）。 */
  suspendSessionSurfaces?(sessionId: string): Promise<void>;

  /** 仅在删除/归档会话或显式重置时，批量回收该会话下全部原生视图与受控租约。 */
  disposeSessionSurfaces?(sessionId: string): Promise<void>;

  /** 欢迎态无缝接力至新会话时，原地重绑原生浏览器表面键而不销毁或重载页面（design/0102）。 */
  rebindSessionSurfaces?(
    fromSessionKey: string,
    toSessionId: string,
  ): Promise<{ reboundCount: number }>;

  /** 订阅主进程推送的受控状态变更（浏览中/人工接管/DevTools 占用/销毁）。 */
  onControlStateChanged?(cb: (event: BrowserControlStateEvent) => void): () => void;

  /** 订阅主进程发出的会话专属受控标签页物化请求。 */
  onTabMaterializeRequest?(cb: (event: BrowserTabMaterializeEvent) => void): () => void;

  /** 订阅用户在内置浏览器页完成圈选并采集的元素标注事件。 */
  onElementAnnotated?(cb: (annotation: BrowserElementAnnotation) => void): () => void;

  /** 订阅内嵌原生浏览器内鼠标中键或新标签页打开链接的事件，返回幂等注销函数。 */
  onOpenLinkInTab?(cb: (event: BrowserOpenLinkInTabEvent) => void): () => void;
}
