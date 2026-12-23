/**
 * `[Main]` 本机电脑控制（Computer Use）主进程模块统一出口。
 *
 * @remarks
 * 仅允许在 Electron `main` 主进程导入，严禁在 `preload`、`shared` 或 `renderer` 引入。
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
