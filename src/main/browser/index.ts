/**
 * `[Main]` 主窗口原生浏览器视图（`WebContentsView`）生命周期与布局同步管理入口。
 *
 * @remarks
 * 仅运行于 Electron `main` 主进程，严禁在 `preload`、`shared` 或 `renderer` 引入。
 * 对应设计见 `design/0013`（内置浏览器面板与原生视图桥接）与 `spec/0004`。
 *
 * ## 核心能力
 *
 * - {@link BrowserSurfaceManager}、{@link BrowserSurfaceEventSink}、
 *   {@link BrowserSurfaceTabSnapshot}：维护多标签原生页面实例、可见视口裁切边界（bounds）与事件派发，
 *   并在窗口销毁或标签关闭时释放底层 `WebContentsView` 资源。
 *
 * @packageDocumentation
 */

export {
  BrowserSurfaceManager,
  computeInsetBrowserBounds,
  validateAllowedBrowserUrl,
  type BrowserSurfaceHost,
} from './browser-surface-manager';
