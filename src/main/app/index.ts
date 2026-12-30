/**
 * `[Main]` 管理 Electron 原生窗口、应用菜单、系统托盘、权限隔离与退出保护的核心壳层模块。
 *
 * @remarks
 * 本模块运行于 Electron `main` 主进程，直接操控 `app`、`BrowserWindow`、`Menu`、`session` 与 `screen`，
 * 严禁在 `preload` 或 `renderer` 进程引入。对应设计与规范见 `design/0001`、
 * `design/0007`、`design/0034` 与 `spec/0004`。
 *
 * ## 核心能力分组
 *
 * - **生命周期与单实例锁**：{@link acquireSingleInstanceLock}、{@link registerAppLifecycle}、
 *   {@link AppLifecycleDependencies}；
 * - **窗口与沙盒隔离**：{@link WindowManager}、{@link WindowManagerOptions}、
 *   {@link resolveAppResourceIconPath}；
 * - **会话权限与导航守卫**：{@link installAppSessionPermissions}、{@link isTrustedAppOrigin}、
 *   {@link PREVIEW_BROWSER_PARTITION}；
 * - **快捷键退出保护（QuitGuard）**：{@link QuitGuardController}、{@link installQuitGuardHandlers}、
 *   {@link DEFAULT_QUIT_HOLD_DURATION_MS}、{@link DEFAULT_QUIT_DOUBLE_TAP_WINDOW_MS}；
 * - **原生应用菜单**：{@link setupApplicationMenu}、{@link ApplicationMenuOptions}；
 * - **系统托盘骨架**：{@link TrayManager}、{@link TrayManagerOptions}、
 *   {@link TrayConnectionStatus}。
 *
 * ## 安全与平台边界
 *
 * - {@link WindowManager} 为所有窗口强制配置 `contextIsolation: true`、`nodeIntegration: false`
 *   与 `sandbox: true`，确保渲染进程无法直接访问 Node 原生模块；
 * - macOS（`darwin`）下保留 `window-all-closed` 后 Dock 常驻特性，采用 `hiddenInset` 标题栏并
 *   构造符合苹果人机规范的首个应用主菜单；Windows/Linux 下关闭全部窗口即退出应用；
 * - 应用退出时由 {@link registerAppLifecycle} 拦截 `before-quit` 异步释放 IPC、托盘与后台连接。
 *
 * @packageDocumentation
 */

export {
  getAuxiliaryWindowKind,
  getFocusedAuxiliaryPanelWindow,
  hasFocusedAuxiliaryPanelWindow,
  isAuxiliaryPanelWindow,
  isAuxiliaryWindow,
  isAuxiliaryWindowOfKind,
  isPluginAuxiliaryWindow,
  markAuxiliaryWindow,
  type AuxiliaryWindowKind,
} from './auxiliary-window';
export {
  acquireSingleInstanceLock,
  isAppQuitting,
  isPreparedForUpdateQuit,
  markAppQuitting,
  markPreparedForUpdateQuit,
  registerAppLifecycle,
  resetAppQuittingForTest,
  resetPreparedForUpdateQuitForTest,
  type AppLifecycleDependencies,
} from './lifecycle';
export {
  DesktopMainLogger,
  getDesktopMainLogger,
  initDesktopMainLogger,
  logMainError,
  logMainInfo,
  logMainWarn,
  sanitizeLogText,
  type DesktopMainLoggerOptions,
  type MainLogLevel,
} from './logger';
export {
  findArtifactOriginInFrameAncestors,
  findPluginOriginInFrameAncestors,
  installMainNetworkGuard,
  MainNetworkGuard,
  type ArtifactFrameOriginMatch,
  type BeforeRequestDetailsLike,
  type DownloadItemLike,
  type MainNetworkGuardOptions,
  type NamedNetworkGuardRule,
  type NetworkGuardFrameLike,
  type NetworkGuardSessionLike,
  type PluginBlockedRequestReport,
  type PluginFrameOriginMatch,
} from './network-guard';
export {
  installAppSessionPermissions,
  isTrustedAppOrigin,
  PREVIEW_BROWSER_PARTITION,
  type InstallAppSessionPermissionsOptions,
  type PermissionSessionLike,
  type PermissionWebContentsLike,
} from './permissions';
export {
  DEFAULT_MAC_REPEAT_GRACE_MS,
  DEFAULT_MAC_REPEAT_HEARTBEAT_TIMEOUT_MS,
  DEFAULT_MENU_ACCELERATOR_DEDUPE_MS,
  DEFAULT_MIN_DOUBLE_TAP_GAP_MS,
  DEFAULT_QUIT_CONFIRM_ANIMATION_MS,
  DEFAULT_QUIT_DOUBLE_TAP_WINDOW_MS,
  DEFAULT_QUIT_HOLD_DURATION_MS,
  formatQuitGuardPrompt,
  installQuitGuardHandlers,
  isQuitCancelEscapeInput,
  isQuitReleaseInput,
  isQuitShortcutInput,
  normalizeQuitGuardPlatform,
  QuitGuardController,
  type QuitGuardControllerOptions,
  type QuitGuardInputLike,
} from './quit-guard';
export { resolveAppResourceIconPath } from './resource-icons';
export {
  IsolatedRuntimeGuardError,
  isPathInForbiddenRoots,
  resolveDesktopRuntimeContext,
  resolveForbiddenLiveVerdorRoots,
  VERDOR_ISOLATION_ENV_KEYS,
  type DesktopRuntimeContext,
  type DesktopRuntimeProfile,
  type IsolatedRuntimeScope,
  type ResolveDesktopRuntimeContextOptions,
} from './runtime-isolation';
export {
  comboToElectronAccelerator,
  DEFAULT_TASK_MANAGER_SHORTCUT,
  setupApplicationMenu,
  type ApplicationMenuOptions,
} from './menu';
export {
  TrayManager,
  type ComputerTrayStatus,
  type PluginWindowTrayItem,
  type PluginWindowsTraySnapshot,
  type TrayConnectionStatus,
  type TrayManagerOptions,
} from './tray';
export {
  WindowManager,
  type WindowManagerOptions,
} from './window-manager';
