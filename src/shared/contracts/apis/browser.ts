/**
 * `[Shared]` Electron 原生内嵌浏览器（`WebContentsView`）跨进程桥接接口契约（`design/0013`）。
 *
 * @remarks
 * 本模块运行于 `[Shared]` 共享层，严禁引入 Electron/Node/DOM 运行时。
 * Electron 预加载脚本在 `window.verdor.browser` 暴露该接口；纯静态 Web 运行时省略此属性。
 */

import type {
  BrowserNavigationState,
  BrowserOccludedResult,
  BrowserPaneKey,
  BrowserViewportBounds,
} from '../../types/browser';

// ==============================
// 原生内嵌浏览器桥接接口契约
// ==============================

/**
 * Electron 主进程 `BrowserSurfaceManager` 暴露给渲染层的白名单桥接接口。
 */
export interface DesktopBrowserBridge {
  /** 在指定分栏加载或导航至受白名单保护的 `http:` / `https:` URL 并同步边界。 */
  navigate(paneKey: BrowserPaneKey, url: string, bounds: BrowserViewportBounds): Promise<void>;

  /** 令指定分栏浏览器后退至上一历史记录。 */
  goBack(paneKey: BrowserPaneKey): Promise<void>;

  /** 令指定分栏浏览器前进至下一历史记录。 */
  goForward(paneKey: BrowserPaneKey): Promise<void>;

  /** 刷新指定分栏浏览器当前页面。 */
  reload(paneKey: BrowserPaneKey): Promise<void>;

  /** 唤起独立分离窗口的 Chromium 原生 DevTools（`openDevTools({ mode: 'detach' })`）。 */
  openDevTools(paneKey: BrowserPaneKey): Promise<void>;

  /** 同步指定分栏原生 `WebContentsView` 在主窗口客户区中的位置与尺寸。 */
  syncBounds(paneKey: BrowserPaneKey, bounds: BrowserViewportBounds): Promise<void>;

  /**
   * 通知主进程当前浏览器视图进入或解除遮挡态。
   *
   * @remarks
   * `occluded === true` 时主进程立即执行 `capturePage()` 返回末帧 PNG Data URL 并隐藏原生视图，
   * 彻底避免原生窗口层穿透 DOM 浮层、全高 Sheet 或高斯模糊动效。
   */
  setOccluded(paneKey: BrowserPaneKey, occluded: boolean): Promise<BrowserOccludedResult>;

  /** 销毁指定分栏的 `WebContentsView` 实例并释放 Chromium 渲染资源。 */
  disposeView(paneKey: BrowserPaneKey): Promise<void>;

  /** 订阅主进程广播的浏览器导航与控制台报错状态快照，返回幂等注销函数。 */
  onNavigationState(cb: (state: BrowserNavigationState) => void): () => void;
}
