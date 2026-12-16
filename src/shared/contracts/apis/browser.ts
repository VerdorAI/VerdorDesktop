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
  BrowserOccludedResult,
  BrowserSurfaceKey,
  BrowserTabControlAction,
  BrowserTabMaterializeEvent,
  BrowserViewportBounds,
  DaemonBrowserCookieEntry,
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
   * `occluded === true` 时默认执行 `capturePage()` 返回末帧 PNG Data URL 并隐藏原生视图（保留页面实例与滚动位置，绝不销毁）；
   * 折叠 Sheet 回到标签列表或切至后台标签时仍保持页面存活，待再次展开时即时恢复。
   */
  setOccluded(paneKey: BrowserSurfaceKey, occluded: boolean): Promise<BrowserOccludedResult>;

  /** 销毁指定分栏或标签页的 `WebContentsView` 实例并释放 Chromium 渲染资源。 */
  disposeView(paneKey: BrowserSurfaceKey): Promise<void>;

  /** 订阅主进程广播的浏览器导航与控制台报错状态快照，返回幂等注销函数。 */
  onNavigationState(cb: (state: BrowserNavigationState) => void): () => void;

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

  /** 订阅主进程推送的受控状态变更（浏览中/人工接管/DevTools 占用/销毁）。 */
  onControlStateChanged?(cb: (event: BrowserControlStateEvent) => void): () => void;

  /** 订阅主进程发出的会话专属受控标签页物化请求。 */
  onTabMaterializeRequest?(cb: (event: BrowserTabMaterializeEvent) => void): () => void;

  /** 订阅用户在内置浏览器页完成圈选并采集的元素标注事件。 */
  onElementAnnotated?(cb: (annotation: BrowserElementAnnotation) => void): () => void;
}
