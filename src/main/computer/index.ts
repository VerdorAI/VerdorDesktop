/**
 * `[Main]` 本机电脑控制（Computer Use）主进程子系统统一出口（`design/0062`、`design/0085`、`incidents/0018`）。
 *
 * @remarks
 * 仅允许在 Electron `main` 主进程导入，严禁在 `preload`、`shared` 或 `renderer` 引入。
 * 遵循 `design/0085` 多机安全隔离硬锁，仅绑定唯一本机 `local_uds` 节点运行；
 * 控制浮窗遵循 `incidents/0018` 空闲隐藏宽限期自动销毁并按需重建。
 *
 * ## 核心能力分组
 *
 * - **协调器**：{@link ComputerController} 与 {@link ComputerControllerDeps}；
 * - **跨端原生辅助客户端**：{@link ComputerHelperClient}、{@link ComputerHelperRpcError} 与 {@link resolveHelperExecutable}；
 * - **应用发现与启动**：{@link DesktopAppLauncher}、{@link isDeniedComputerApp} 与 {@link parseDesktopShortcut}；
 * - **透明控制浮窗**：{@link ComputerControlWindowManager} 与 {@link buildComputerControlWindowI18n}。
 *
 * @packageDocumentation
 */

export {
  buildComputerControlWindowI18n,
  ComputerControlWindowManager,
  isAuxiliaryComputerWindow,
  markAuxiliaryComputerWindow,
  sanitizeComputerPreviewDataUrl,
  type ComputerControlWindowCallbacks,
  type ComputerControlWindowI18n,
  type ComputerControlWindowPayload,
  type ComputerControlWindowUpdateOptions,
} from './control-window';
export {
  ComputerHelperClient,
  ComputerHelperRpcError,
  computeSubmitTurnDigestSha256,
  normalizeElevatedExeName,
  resolveHelperExecutable,
  type ComputerHelperTransport,
  type HelperActParams,
  type HelperActResult,
  type HelperBindWindowParams,
  type HelperBindWindowResult,
  type HelperCancelParams,
  type HelperCancelResult,
  type HelperDeliveryOutcome,
  type HelperHandshakeResult,
  type HelperObserveNode,
  type HelperObserveParams,
  type HelperObserveResult,
  type HelperPollWindowStateResult,
  type HelperWindowEntry,
  type ResolveHelperExecutableOptions,
  type ResolvedHelperExecutable,
} from './helper-client';
export {
  DesktopAppLauncher,
  deriveWindowAppId,
  isDeniedComputerApp,
  matchInstalledApp,
  parseDesktopShortcut,
  scanLinuxDesktopEntries,
  type ComputerAppLauncher,
  type FindInstalledAppQuery,
  type InstalledDesktopApp,
} from './app-launcher';
export {
  ComputerController,
  type ComputerControllerDeps,
} from './computer-controller';
