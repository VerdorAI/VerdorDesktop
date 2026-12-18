/**
 * `[Main]` 主窗口原生浏览器视图（`WebContentsView`）与 Browser Use 自动化控制器统一入口。
 *
 * @remarks
 * 仅运行于 Electron `main` 主进程，严禁在 `preload`、`shared` 或 `renderer` 引入。
 * 对应设计见 `design/0013`（内置浏览器面板）、`design/0061`（Browser Use 人机共驾）与 `spec/0004`。
 *
 * @packageDocumentation
 */

export {
  BrowserSurfaceManager,
  computeInsetBrowserBounds,
  validateAllowedBrowserUrl,
  type BrowserSurfaceDisposeReason,
  type BrowserSurfaceHost,
  type BrowserSurfaceManagerHooks,
  type EnsureIsolatedSurfaceOptions,
  type OffscreenSurfaceHost,
} from './browser-surface-manager';
export {
  ALLOWED_ADVANCED_CDP_METHODS,
  BrowserAutomationController,
  compressScreenshotProportionally,
  type BrowserAutomationControllerDeps,
  type IncomingBrowserCommand,
  type OutgoingBrowserCommandResult,
} from './automation-controller';
export {
  compileAXTreeNodes,
  parseRefEpoch,
  type AXRefTarget,
  type AXSnapshotOptions,
  type AXSnapshotResult,
  type CdpAXNode,
} from './ax-snapshot';
export {
  ExternalWindowDofOverlayManager,
  MIN_EXPANDED_EXTERNAL_WINDOW_HEIGHT,
  MIN_EXPANDED_EXTERNAL_WINDOW_WIDTH,
  isExternalWindowFullyExpanded,
  type ExternalWindowOverlayRect,
  type InwardDofOverlayMode,
} from './dof-overlay-injector';
export {
  cancelElementAnnotationPicker,
  runElementAnnotationPicker,
} from './annotation-injector';
export {
  OverlayPortalManager,
  computeOverlayPortalScreenRect,
  isOverlayPortalWindowOpen,
  type OverlayPortalManagerHost,
} from './overlay-portal-manager';
