/**
 * `[Main]` 诊断日志导出与本机日志目录定位 IPC 处理器注册（`design/0077`）。
 */

import { ipcMain } from 'electron';
import type { ExportDiagnosticLogsOptions } from '../../shared/contracts/apis/diagnostics';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type { ConnectionManager } from '../connection-manager';
import { createDesktopLogExporter, type DesktopLogExporter } from '../diagnostics/log-exporter';
import type { DesktopUpdaterService } from '../updater';
import { extractScopedIpcArgs } from './node-scope';

// ==============================
// 导出诊断日志 IPC 注册函数
// ==============================

/**
 * `[Main]` 注册 `diagnosticsExportLogs`、`diagnosticsOpenLogsDir` 与 `diagnosticsRevealLastExport` 处理器。
 */
export function registerDiagnosticsIpc(
  manager: ConnectionManager,
  updater?: DesktopUpdaterService,
  exporterOverride?: DesktopLogExporter,
): string[] {
  const exporter = exporterOverride ?? createDesktopLogExporter(manager, updater);

  ipcMain.handle(IPC_INVOKE.diagnosticsExportLogs, (_evt, ...rawArgs: unknown[]) => {
    const { nodeId, args } = extractScopedIpcArgs(rawArgs);
    const options = args[0] as ExportDiagnosticLogsOptions;
    if (nodeId && (!options.targetNodeIds || options.targetNodeIds.length === 0)) {
      return exporter.exportLogs({ ...options, targetNodeIds: [nodeId] });
    }
    return exporter.exportLogs(options);
  });
  ipcMain.handle(IPC_INVOKE.diagnosticsOpenLogsDir, () => exporter.openLogsDir());
  ipcMain.handle(IPC_INVOKE.diagnosticsRevealLastExport, () => exporter.revealLastExport());

  return [
    IPC_INVOKE.diagnosticsExportLogs,
    IPC_INVOKE.diagnosticsOpenLogsDir,
    IPC_INVOKE.diagnosticsRevealLastExport,
  ];
}
