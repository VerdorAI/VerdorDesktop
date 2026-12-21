/**
 * `[Preload]` 诊断日志导出与本机日志目录定位白名单命名空间桥接（`design/0077`）。
 */

import { ipcRenderer } from 'electron';
import type { DesktopDiagnosticsBridge } from '../../shared/contracts/apis/diagnostics';
import { IPC_INVOKE } from '../../shared/contracts/channels';

// ==============================
// 导出诊断日志预加载命名空间
// ==============================

/** 挂载至 `window.verdor.diagnostics` 的白名单诊断日志导出桥接对象。 */
export const diagnosticsApi: DesktopDiagnosticsBridge = {
  exportLogs: (options) => ipcRenderer.invoke(IPC_INVOKE.diagnosticsExportLogs, options),
  openLogsDir: () => ipcRenderer.invoke(IPC_INVOKE.diagnosticsOpenLogsDir),
  revealLastExport: () => ipcRenderer.invoke(IPC_INVOKE.diagnosticsRevealLastExport),
};
