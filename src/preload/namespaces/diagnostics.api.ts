/**
 * `[Preload]` 诊断日志导出与本机日志目录定位白名单命名空间桥接（`design/0077`）。
 */

import type { DesktopDiagnosticsBridge } from '../../shared/contracts/apis/diagnostics';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import { defaultPreloadInvoke, type PreloadInvokeFn } from './connection.api';

// ==============================
// 导出诊断日志预加载命名空间
// ==============================

/** 构造挂在 `window.verdor.diagnostics` 的白名单诊断日志导出桥接对象。 */
export function createDiagnosticsApi(
  invoke: PreloadInvokeFn = defaultPreloadInvoke,
): DesktopDiagnosticsBridge {
  return {
    exportLogs: (options) => invoke(IPC_INVOKE.diagnosticsExportLogs, options),
    openLogsDir: () => defaultPreloadInvoke(IPC_INVOKE.diagnosticsOpenLogsDir),
    revealLastExport: () => defaultPreloadInvoke(IPC_INVOKE.diagnosticsRevealLastExport),
  };
}

/** 挂载至 `window.verdor.diagnostics` 的白名单诊断日志导出桥接对象。 */
export const diagnosticsApi: DesktopDiagnosticsBridge = createDiagnosticsApi();
