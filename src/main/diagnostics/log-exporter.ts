/**
 * `[Main]` 桌面端四拓扑诊断日志采集、双层脱敏与零依赖标准 PKZIP 导出引擎（`design/0077`）。
 *
 * @remarks
 * 本模块运行于 Electron `main` 主进程，严守以下工程与安全边界：
 * 1. **四拓扑闭环**：支持本机直连、远端节点（TLS / SSH / VerdorHub E2EE）、旧版 Daemon（`UNIMPLEMENTED`）
 *    与本机断连/启动崩溃离线回退；任何单源异常或超时均降级为部分导出，绝不阻断其余可用日志保存；
 * 2. **`design/0058` 隔离护栏**：本机离线回退读取 `<hostDir>/logs/daemon.log*` 时，在非打包隔离态下
 *    强制核验 `isPathInForbiddenRoots`，绝不越界读取宿主机线上 `~/.verdor/`；
 * 3. **安全文件读写**：所有读盘强制 `lstat` 拒绝符号链接与非常规文件、白名单文件名、行边界尾读限长；
 *    落盘目标拒绝符号链接并经同目录随机 `.tmp`（`0600`）原子重命名写入；
 * 4. **零路径越权**：渲染层不传入任意文件路径，打开本机日志目录与定位最近导出的 `.zip` 均由本模块内部解析。
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { app, BrowserWindow, dialog, shell } from 'electron';
import type {
  DiagnosticSourceSummary,
  ExportDiagnosticLogsOptions,
  ExportDiagnosticLogsResult,
  RendererLogEntry,
} from '../../shared/contracts/apis/diagnostics';
import type { DesktopUpdaterSnapshot } from '../../shared/contracts/apis/updater';
import {
  DIAGNOSTIC_LOG_TRUNCATED_BANNER,
  buildDiagnosticArchiveFileName,
  buildZipArchive,
  filterDiagnosticLogLinesSince,
  resolveSinceUnixMs,
  sanitizeDiagnosticText,
  sanitizeDiagnosticValue,
  tailTruncateUtf8OnLineBoundary,
  type DiagnosticRedactionOptions,
  type ZipEntryInput,
} from '../../shared/diagnostics';
import type {
  ConnectionState,
  DeviceRecord,
  ExportDiagnosticLogsRequest,
  ExportDiagnosticLogsResponse__Output,
  GetDiagnosticsResponse__Output,
  GetIdentityResponse__Output,
} from '../../shared/types';
import { logMainInfo, logMainWarn } from '../app/logger';
import { getMainLocale, tMain } from '../i18n';
import { isPathInForbiddenRoots } from '../app/runtime-isolation';
import type { ConnectionManager, SidecarExitDiagnosticEntry } from '../connection-manager';
import type { ResolvedVerdorPaths } from '../daemon/paths';
import { ensurePrivateDir } from '../storage/store-sanitize';
import type { DesktopUpdaterService } from '../updater';

// ==============================
// 导出常量、可注入依赖契约与主进程导出器
// ==============================

const MAX_LOCAL_MAIN_LOG_BYTES = 2 * 1024 * 1024;
const MAX_LOCAL_DAEMON_FALLBACK_BYTES = 4 * 1024 * 1024;
const MAX_DAEMON_RPC_TOTAL_BYTES = 4 * 1024 * 1024;
const MAX_BOOT_STDERR_BYTES = 64 * 1024;
const MAX_BOOT_STDERR_FILES = 5;
const MAX_RENDERER_LOG_BYTES = 512 * 1024;
const DAEMON_RPC_TIMEOUT_MS = 15_000;
const BOOT_STDERR_FILE_PREFIX = 'daemon-boot-';

/** 可注入的外部依赖契约（便于单测完整覆盖在线、离线、降级与隔离护栏场景）。 */
export interface DesktopLogExporterDeps {
  readonly getPaths: () => ResolvedVerdorPaths;
  readonly getConnectionState: () => ConnectionState;
  readonly isIsolatedRuntime: () => boolean;
  readonly getForbiddenLiveVerdorRoots: () => readonly string[];
  readonly getRecentSidecarExits: () => readonly SidecarExitDiagnosticEntry[];
  readonly exportDaemonLogsRpc: (
    req: ExportDiagnosticLogsRequest,
  ) => Promise<ExportDiagnosticLogsResponse__Output>;
  readonly getDaemonDiagnosticsRpc: () => Promise<GetDiagnosticsResponse__Output>;
  readonly getDaemonIdentityRpc: () => Promise<GetIdentityResponse__Output>;
  /** 可选多设备并行池采集回调（供按 `targetNodeIds` 或多机并连分目录打包 `daemon-<alias>/`）。 */
  readonly listConnectedDevices?: () => readonly DeviceRecord[];
  readonly exportDaemonLogsForNodeRpc?: (
    nodeId: string,
    req: ExportDiagnosticLogsRequest,
  ) => Promise<ExportDiagnosticLogsResponse__Output>;
  readonly getDaemonDiagnosticsForNodeRpc?: (
    nodeId: string,
  ) => Promise<GetDiagnosticsResponse__Output>;
  readonly getDaemonIdentityForNodeRpc?: (
    nodeId: string,
  ) => Promise<GetIdentityResponse__Output>;
  readonly getUpdaterSnapshot?: () => DesktopUpdaterSnapshot | null;
  readonly getDesktopVersion?: () => string;
  readonly getDefaultDownloadDir?: () => string;
  readonly showSaveDialog?: (defaultPath: string) => Promise<string | null>;
  readonly openPath?: (targetPath: string) => Promise<string>;
  readonly showItemInFolder?: (targetPath: string) => void;
  readonly now?: () => Date;
}

/**
 * `[Main]` 桌面端诊断日志收集、脱敏与 `.zip` 原子落盘协调器。
 */
export class DesktopLogExporter {
  private readonly deps: DesktopLogExporterDeps;
  private lastExportedPath: string | null = null;

  constructor(deps: DesktopLogExporterDeps) {
    this.deps = deps;
  }

  /**
   * 弹出原生保存对话框，按四拓扑收集、脱敏并原子写入标准 `.zip` 诊断日志压缩包。
   */
  public async exportLogs(
    options: ExportDiagnosticLogsOptions,
  ): Promise<ExportDiagnosticLogsResult> {
    const nowDate = this.deps.now ? this.deps.now() : new Date();
    const nowMs = nowDate.getTime();
    const defaultFileName = buildDiagnosticArchiveFileName(nowDate);
    const defaultDir = this.resolveDefaultSaveDir();
    const chosenPath = await this.pickSaveTarget(path.join(defaultDir, defaultFileName));
    if (!chosenPath) {
      return { status: 'cancelled' };
    }

    const targetPath = path.resolve(chosenPath);
    assertSafeOutputTarget(targetPath);

    const paths = this.deps.getPaths();
    const connState = this.deps.getConnectionState();
    const sinceUnixMs = resolveSinceUnixMs(options.timeRange, nowMs);
    const homeDirs = collectLocalHomeDirs(paths.homeDir);
    const redactOpts: DiagnosticRedactionOptions = {
      maskHomeDir: Boolean(options.maskHomeDir),
      homeDirs,
    };

    const entries: ZipEntryInput[] = [];
    const includedSources: DiagnosticSourceSummary[] = [];
    const warnings: string[] = [];
    let totalRedactionCount = 0;
    let partial = false;
    let daemonLogSource: 'rpc' | 'local_disk_fallback' | 'skipped' | 'unavailable' = 'skipped';

    const pushTextEntry = (
      archivePath: string,
      content: string,
      meta: {
        originalBytes: number;
        truncated: boolean;
        redactionCount: number;
        mtime?: number;
      },
    ) => {
      const byteLength = Buffer.byteLength(content, 'utf8');
      entries.push({ name: archivePath, data: content, mtime: meta.mtime ?? nowMs });
      includedSources.push({
        path: archivePath,
        bytes: byteLength,
        originalBytes: meta.originalBytes,
        truncated: meta.truncated,
        redactionCount: meta.redactionCount,
      });
      totalRedactionCount += meta.redactionCount;
    };

    // 1. 收集桌面主进程、启动 stderr 与渲染层近期运行日志。
    if (options.includeAppLogs) {
      const mainLogFiles = [
        { diskPath: paths.desktopLogFile, archivePath: 'desktop/main.log' },
        { diskPath: `${paths.desktopLogFile}.1`, archivePath: 'desktop/main.1.log' },
      ];
      for (const item of mainLogFiles) {
        const res = readLocalLogFile(
          item.diskPath,
          sinceUnixMs,
          MAX_LOCAL_MAIN_LOG_BYTES,
          redactOpts,
        );
        if (res.warning) {
          warnings.push(`${res.warning}:${item.archivePath}`);
        }
        if (res.content) {
          pushTextEntry(item.archivePath, res.content, {
            originalBytes: res.originalBytes,
            truncated: res.truncated,
            redactionCount: res.redactionCount,
            mtime: res.mtimeMs,
          });
        }
      }

      const bootSummary = collectBootAndSidecarLogs(
        paths.desktopLogsDir,
        this.deps.getRecentSidecarExits(),
        sinceUnixMs,
        redactOpts,
      );
      if (bootSummary.content) {
        pushTextEntry('desktop/daemon-boot.log', bootSummary.content, {
          originalBytes: bootSummary.originalBytes,
          truncated: bootSummary.truncated,
          redactionCount: bootSummary.redactionCount,
        });
      }

      const rendererSummary = formatRendererLogs(
        options.rendererLogs ?? [],
        sinceUnixMs,
        redactOpts,
      );
      if (rendererSummary.content) {
        pushTextEntry('desktop/renderer.log', rendererSummary.content, {
          originalBytes: rendererSummary.originalBytes,
          truncated: rendererSummary.truncated,
          redactionCount: rendererSummary.redactionCount,
        });
      }
    }

    // 2. 收集已连服务日志 / 插件日志 / 服务端诊断（多设备按 daemon-<alias>/ 分目录打包；单设备保持 daemon/ 兼容）。
    const wantsDaemonRpc =
      options.includeServiceLogs || options.includePluginLogs || options.includeDiagnostics;
    let daemonRpcResp: ExportDiagnosticLogsResponse__Output | null = null;
    let fallbackDiagnostics: GetDiagnosticsResponse__Output | null = null;
    let identityResp: GetIdentityResponse__Output | null = null;
    const perDeviceDiagnostics: Array<Record<string, unknown>> = [];

    const connectedDevices = this.deps.listConnectedDevices
      ? this.deps.listConnectedDevices().filter((d) => d.status === 'connected')
      : [];
    const requestedNodeIds = Array.from(
      new Set((options.targetNodeIds ?? []).map((id) => id.trim()).filter(Boolean)),
    );
    const useMultiNodeLayout =
      wantsDaemonRpc && (requestedNodeIds.length > 0 || connectedDevices.length > 1);

    if (useMultiNodeLayout) {
      const targets: Array<{ readonly nodeId: string; readonly device: DeviceRecord | null }> =
        requestedNodeIds.length > 0
          ? requestedNodeIds.map((id) => {
              const matched = connectedDevices.find(
                (d) => d.deviceId === id || d.daemonId === id,
              );
              return { nodeId: matched?.deviceId ?? id, device: matched ?? null };
            })
          : connectedDevices.map((d) => ({ nodeId: d.deviceId, device: d }));

      const usedSlugs = new Set<string>();
      let anyRpcSucceeded = false;
      let anyLocalFallbackSucceeded = false;

      for (const target of targets) {
        const dirSlug = buildSafeDeviceLogDirSlug(
          target.device?.alias || target.device?.hostname || target.nodeId,
          target.nodeId,
          usedSlugs,
        );
        const dirPrefix = `daemon-${dirSlug}`;
        const exportRpc = this.deps.exportDaemonLogsForNodeRpc
          ? (req: ExportDiagnosticLogsRequest) =>
              this.deps.exportDaemonLogsForNodeRpc!(target.nodeId, req)
          : this.deps.exportDaemonLogsRpc;
        const identityRpc = this.deps.getDaemonIdentityForNodeRpc
          ? () => this.deps.getDaemonIdentityForNodeRpc!(target.nodeId)
          : this.deps.getDaemonIdentityRpc;
        const diagRpc = this.deps.getDaemonDiagnosticsForNodeRpc
          ? () => this.deps.getDaemonDiagnosticsForNodeRpc!(target.nodeId)
          : this.deps.getDaemonDiagnosticsRpc;

        const [rpcOutcome, identOutcome] = await Promise.allSettled([
          options.includeServiceLogs || options.includePluginLogs
            ? withTimeout(
                exportRpc({
                  sinceUnixMs,
                  maxTotalBytes: MAX_DAEMON_RPC_TOTAL_BYTES,
                  includePluginLogs: Boolean(options.includePluginLogs),
                  includeDiagnostics: Boolean(options.includeDiagnostics),
                  maskHomeDir: Boolean(options.maskHomeDir),
                }),
                DAEMON_RPC_TIMEOUT_MS,
                `export_daemon_logs_timeout:${target.nodeId}`,
              )
            : Promise.resolve(null),
          options.includeDiagnostics
            ? withTimeout(identityRpc(), DAEMON_RPC_TIMEOUT_MS, `get_identity_timeout:${target.nodeId}`)
            : Promise.resolve(null),
        ]);

        const devIdentity = identOutcome.status === 'fulfilled' ? identOutcome.value : null;
        let devRpcResp: ExportDiagnosticLogsResponse__Output | null = null;
        let devFallbackDiag: GetDiagnosticsResponse__Output | null = null;
        let devSource: 'rpc' | 'local_disk_fallback' | 'skipped' | 'unavailable' = 'skipped';

        if (rpcOutcome.status === 'fulfilled' && rpcOutcome.value) {
          devRpcResp = rpcOutcome.value;
          devSource = 'rpc';
          anyRpcSucceeded = true;
          for (const w of devRpcResp.warnings ?? []) {
            if (w) warnings.push(`daemon:${target.nodeId}:${w}`);
          }
          const serverCount = Number(devRpcResp.totalRedactionCount ?? 0);
          for (const file of devRpcResp.files ?? []) {
            const safeBase = sanitizeDaemonArchiveFileName(file.name);
            if (!safeBase || !file.content) continue;
            const clientPass = sanitizeDiagnosticText(file.content, redactOpts);
            const fileRedactions = Number(file.redactionCount ?? 0) + clientPass.redactionCount;
            pushTextEntry(`${dirPrefix}/${safeBase}`, clientPass.text, {
              originalBytes: Number(
                file.originalBytes ?? Buffer.byteLength(clientPass.text, 'utf8'),
              ),
              truncated: Boolean(file.truncated),
              redactionCount: fileRedactions,
              mtime: Number(file.modifiedUnixMs ?? 0) || nowMs,
            });
          }
          const filesServerRedactions = (devRpcResp.files ?? []).reduce(
            (sum, f) => sum + Number(f.redactionCount ?? 0),
            0,
          );
          if (serverCount > filesServerRedactions) {
            totalRedactionCount += serverCount - filesServerRedactions;
          }
        } else if (rpcOutcome.status === 'rejected') {
          const errMsg =
            rpcOutcome.reason instanceof Error
              ? rpcOutcome.reason.message
              : String(rpcOutcome.reason);
          const isUnimplemented = /UNIMPLEMENTED/i.test(errMsg);
          const isLocalTarget = Boolean(
            target.device?.isLocalTransport ?? (targets.length === 1 && connState.isLocalTransport),
          );
          if (isLocalTarget && options.includeServiceLogs) {
            warnings.push(
              isUnimplemented
                ? `daemon_rpc_unimplemented_fallback_local_disk:${target.nodeId}`
                : `daemon_rpc_failed_fallback_local_disk:${target.nodeId}`,
            );
            const fb = this.collectLocalDaemonFallback(
              paths,
              sinceUnixMs,
              redactOpts,
              pushTextEntry,
              warnings,
              dirPrefix,
            );
            devSource = fb ? 'local_disk_fallback' : 'unavailable';
            if (fb) {
              anyLocalFallbackSucceeded = true;
            } else {
              partial = true;
            }
          } else if (options.includeServiceLogs || options.includePluginLogs) {
            devSource = 'unavailable';
            partial = true;
            warnings.push(
              isUnimplemented
                ? `remote_daemon_export_unimplemented:${target.nodeId}`
                : `remote_daemon_logs_unavailable:${target.nodeId}`,
            );
          }
        }

        if (options.includeDiagnostics && !devRpcResp?.diagnostics) {
          try {
            devFallbackDiag = await withTimeout(
              diagRpc(),
              DAEMON_RPC_TIMEOUT_MS,
              `get_diagnostics_timeout:${target.nodeId}`,
            );
          } catch {
            warnings.push(`daemon_diagnostics_unavailable:${target.nodeId}`);
          }
        }

        perDeviceDiagnostics.push({
          nodeId: target.nodeId,
          directory: dirPrefix,
          alias: target.device?.alias || target.device?.hostname || target.nodeId,
          isLocalTransport: Boolean(target.device?.isLocalTransport),
          activeLinkKind: target.device?.activeLinkKind ?? null,
          daemonLogSource: devSource,
          daemonRuntime: devRpcResp
            ? {
                daemonId: devRpcResp.daemonId,
                daemonVersion: devRpcResp.daemonVersion,
                daemonEpoch: devRpcResp.daemonEpoch,
                goos: devRpcResp.goos,
                goarch: devRpcResp.goarch,
              }
            : null,
          identity: devIdentity,
          diagnostics: devRpcResp?.diagnostics ?? devFallbackDiag,
        });
      }

      daemonLogSource = anyRpcSucceeded
        ? 'rpc'
        : anyLocalFallbackSucceeded
          ? 'local_disk_fallback'
          : options.includeServiceLogs || options.includePluginLogs
            ? 'unavailable'
            : 'skipped';
    } else if (wantsDaemonRpc && connState.status === 'connected') {
      const [rpcOutcome, identOutcome] = await Promise.allSettled([
        options.includeServiceLogs || options.includePluginLogs
          ? withTimeout(
              this.deps.exportDaemonLogsRpc({
                sinceUnixMs,
                maxTotalBytes: MAX_DAEMON_RPC_TOTAL_BYTES,
                includePluginLogs: Boolean(options.includePluginLogs),
                includeDiagnostics: Boolean(options.includeDiagnostics),
                maskHomeDir: Boolean(options.maskHomeDir),
              }),
              DAEMON_RPC_TIMEOUT_MS,
              'export_daemon_logs_timeout',
            )
          : Promise.resolve(null),
        options.includeDiagnostics
          ? withTimeout(
              this.deps.getDaemonIdentityRpc(),
              DAEMON_RPC_TIMEOUT_MS,
              'get_identity_timeout',
            )
          : Promise.resolve(null),
      ]);

      if (identOutcome.status === 'fulfilled') {
        identityResp = identOutcome.value;
      }

      if (rpcOutcome.status === 'fulfilled' && rpcOutcome.value) {
        daemonRpcResp = rpcOutcome.value;
        daemonLogSource = 'rpc';
        for (const w of daemonRpcResp.warnings ?? []) {
          if (w) warnings.push(`daemon:${w}`);
        }
        const serverCount = Number(daemonRpcResp.totalRedactionCount ?? 0);
        for (const file of daemonRpcResp.files ?? []) {
          const safeBase = sanitizeDaemonArchiveFileName(file.name);
          if (!safeBase || !file.content) {
            continue;
          }
          // 防御性二次脱敏（幂等，若服务端已脱敏则 clientHits 为 0）。
          const clientPass = sanitizeDiagnosticText(file.content, redactOpts);
          const fileRedactions = Number(file.redactionCount ?? 0) + clientPass.redactionCount;
          pushTextEntry(`daemon/${safeBase}`, clientPass.text, {
            originalBytes: Number(file.originalBytes ?? Buffer.byteLength(clientPass.text, 'utf8')),
            truncated: Boolean(file.truncated),
            redactionCount: fileRedactions,
            mtime: Number(file.modifiedUnixMs ?? 0) || nowMs,
          });
        }
        // 将仅在诊断自检中发生的脱敏计数补入总量（避免重复累加文件已计入部分）。
        const filesServerRedactions = (daemonRpcResp.files ?? []).reduce(
          (sum, f) => sum + Number(f.redactionCount ?? 0),
          0,
        );
        if (serverCount > filesServerRedactions) {
          totalRedactionCount += serverCount - filesServerRedactions;
        }
      } else if (rpcOutcome.status === 'rejected') {
        const errMsg = rpcOutcome.reason instanceof Error ? rpcOutcome.reason.message : String(rpcOutcome.reason);
        const isUnimplemented = /UNIMPLEMENTED/i.test(errMsg);
        if (connState.isLocalTransport && options.includeServiceLogs) {
          warnings.push(
            isUnimplemented
              ? 'daemon_rpc_unimplemented_fallback_local_disk'
              : 'daemon_rpc_failed_fallback_local_disk',
          );
          const fb = this.collectLocalDaemonFallback(
            paths,
            sinceUnixMs,
            redactOpts,
            pushTextEntry,
            warnings,
          );
          daemonLogSource = fb ? 'local_disk_fallback' : 'unavailable';
          if (!fb) {
            partial = true;
          }
        } else if (options.includeServiceLogs || options.includePluginLogs) {
          daemonLogSource = 'unavailable';
          partial = true;
          warnings.push(
            isUnimplemented
              ? 'remote_daemon_export_unimplemented'
              : 'remote_daemon_logs_unavailable',
          );
        }
      }

      if (options.includeDiagnostics && !daemonRpcResp?.diagnostics) {
        try {
          fallbackDiagnostics = await withTimeout(
            this.deps.getDaemonDiagnosticsRpc(),
            DAEMON_RPC_TIMEOUT_MS,
            'get_diagnostics_timeout',
          );
        } catch {
          warnings.push('daemon_diagnostics_unavailable');
        }
      }
    } else if (options.includeServiceLogs) {
      // 离线/未连接态：尝试安全读取本机宿主机日志目录作为排障回退。
      const fb = this.collectLocalDaemonFallback(
        paths,
        sinceUnixMs,
        redactOpts,
        pushTextEntry,
        warnings,
      );
      daemonLogSource = fb ? 'local_disk_fallback' : 'unavailable';
      if (!fb) {
        partial = true;
        warnings.push('local_daemon_logs_not_found');
      }
    }

    // 3. 汇总脱敏环境与连接自检报告 diagnostics.json。
    if (options.includeDiagnostics) {
      const updaterSnap = this.deps.getUpdaterSnapshot ? this.deps.getUpdaterSnapshot() : null;
      const rawDiagnosticsDoc = {
        exportedAt: nowDate.toISOString(),
        runtime: 'electron',
        desktop: {
          version: this.deps.getDesktopVersion ? this.deps.getDesktopVersion() : app.getVersion(),
          electronVersion: process.versions.electron ?? 'unknown',
          nodeVersion: process.versions.node ?? 'unknown',
          platform: process.platform,
          arch: process.arch,
          osRelease: os.release(),
          isolatedRuntime: this.deps.isIsolatedRuntime(),
          verdorRootDir: paths.verdorRootDir,
          desktopLogsDir: paths.desktopLogsDir,
        },
        updater: updaterSnap
          ? {
              channel: updaterSnap.channel,
              desktopVersion: updaterSnap.desktopVersion,
              desktopStatus: updaterSnap.desktop.status,
              desktopLatestVersion: updaterSnap.desktop.latestVersion ?? null,
              serviceStatus: updaterSnap.service?.status ?? null,
              serviceLatestVersion: updaterSnap.service?.latestVersion ?? null,
            }
          : null,
        connection: {
          status: connState.status,
          mode: connState.mode,
          isLocalTransport: connState.isLocalTransport,
          transportLabel: connState.transportLabel,
          endpointAddress: connState.endpointAddress,
          clientId: connState.clientId,
          connectedAtUnixMs: connState.connectedAtUnixMs,
          latencyMs: connState.latencyMs ?? null,
          reconnecting: Boolean(connState.reconnecting),
          reconnectAttempt: connState.reconnectAttempt ?? 0,
          lastPingUnixMs: connState.lastPingUnixMs ?? null,
          handshake: connState.handshake,
          error: connState.error,
        },
        daemonLogSource,
        daemonRuntime: daemonRpcResp
          ? {
              daemonId: daemonRpcResp.daemonId,
              daemonVersion: daemonRpcResp.daemonVersion,
              daemonEpoch: daemonRpcResp.daemonEpoch,
              goos: daemonRpcResp.goos,
              goarch: daemonRpcResp.goarch,
            }
          : null,
        identity: identityResp,
        diagnostics: daemonRpcResp?.diagnostics ?? fallbackDiagnostics,
        ...(perDeviceDiagnostics.length > 0 ? { devices: perDeviceDiagnostics } : {}),
        uiPreferences: options.uiPreferences ?? null,
      };
      const sanitizedDoc = sanitizeDiagnosticValue(rawDiagnosticsDoc, redactOpts);
      const docText = `${JSON.stringify(sanitizedDoc.value, null, 2)}\n`;
      pushTextEntry('diagnostics.json', docText, {
        originalBytes: Buffer.byteLength(docText, 'utf8'),
        truncated: false,
        redactionCount: sanitizedDoc.redactionCount,
      });
    }

    // 4. 按当前主进程 locale 生成恒定 ASCII 英文文件名的人类可读摘要 SUMMARY.txt，并构建 manifest.json 置于归档首位。
    const activeLocale = getMainLocale();
    const summaryText = buildLocalizedDiagnosticSummary({
      exportedAt: nowDate.toISOString(),
      locale: activeLocale,
      timeRange: options.timeRange,
      daemonLogSource,
      partial,
      totalRedactionCount,
      maskHomeDir: Boolean(options.maskHomeDir),
      warnings,
      sources: includedSources,
    });
    const manifestObj = {
      schemaVersion: 1,
      exportedAt: nowDate.toISOString(),
      runtime: 'electron',
      locale: activeLocale,
      timeRange: options.timeRange,
      sinceUnixMs,
      maskHomeDir: Boolean(options.maskHomeDir),
      daemonLogSource,
      partial,
      totalRedactionCount,
      warnings,
      sources: includedSources,
    };
    const manifestJson = `${JSON.stringify(manifestObj, null, 2)}\n`;
    const finalEntries: ZipEntryInput[] = [
      { name: 'manifest.json', data: manifestJson, mtime: nowMs },
      { name: 'SUMMARY.txt', data: summaryText, mtime: nowMs },
      ...entries,
    ];

    // 5. 打包标准 PKZIP（使用 Node 内置 zlib.deflateRawSync，零新增依赖）并原子落盘。
    const zipBytes = await buildZipArchive(finalEntries, {
      deflateRaw: (buf) => new Uint8Array(zlib.deflateRawSync(buf, { level: 6 })),
    });
    writeArchiveAtomically(targetPath, zipBytes);
    this.lastExportedPath = targetPath;

    const fileName = path.basename(targetPath);
    logMainInfo('diagnostics', 'Exported diagnostic log archive', {
      fileName,
      archiveBytes: zipBytes.byteLength,
      fileCount: finalEntries.length,
      totalRedactionCount,
      partial,
      daemonLogSource,
    });

    return {
      status: 'exported',
      fileName,
      archiveBytes: zipBytes.byteLength,
      fileCount: finalEntries.length,
      totalRedactionCount,
      partial,
      warnings,
      includedSources,
      manifestPreviewJson: manifestJson.trimEnd(),
    };
  }

  /**
   * 在系统文件管理器中打开本机桌面日志目录（安全解析并拒绝符号链接）。
   */
  public async openLogsDir(): Promise<void> {
    const paths = this.deps.getPaths();
    const logsDir = paths.desktopLogsDir;
    ensurePrivateDir(logsDir, paths.verdorRootDir);
    const stat = fs.lstatSync(logsDir);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error(`[DIAGNOSTICS_LOGS_DIR_INVALID] ${tMain('diagnostics:export.errors.logsDirInvalid')}`);
    }
    const openPathFn = this.deps.openPath ?? ((target: string) => shell.openPath(target));
    const errMsg = await openPathFn(logsDir);
    if (typeof errMsg === 'string' && errMsg.trim().length > 0) {
      throw new Error(`[DIAGNOSTICS_OPEN_LOGS_DIR_FAILED] ${errMsg.trim()}`);
    }
  }

  /**
   * 在系统文件管理器中定位并高亮最近一次导出的诊断日志压缩包。
   */
  public async revealLastExport(): Promise<void> {
    const target = this.lastExportedPath;
    if (!target) {
      throw new Error(`[DIAGNOSTICS_NO_RECENT_EXPORT] ${tMain('diagnostics:export.errors.noRecentExport')}`);
    }
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(target);
    } catch {
      throw new Error(`[DIAGNOSTICS_EXPORT_NOT_FOUND] ${tMain('diagnostics:export.errors.exportNotFound')}`);
    }
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new Error(`[DIAGNOSTICS_EXPORT_INVALID] ${tMain('diagnostics:export.errors.exportInvalid')}`);
    }
    const showFn =
      this.deps.showItemInFolder ?? ((p: string) => shell.showItemInFolder(p));
    showFn(target);
  }

  private resolveDefaultSaveDir(): string {
    if (this.deps.getDefaultDownloadDir) {
      return this.deps.getDefaultDownloadDir();
    }
    try {
      const dl = app.getPath('downloads');
      if (dl?.trim()) return dl;
    } catch {
      // 回退至桌面或用户主目录
    }
    try {
      const desk = app.getPath('desktop');
      if (desk?.trim()) return desk;
    } catch {
      // 忽略
    }
    return os.homedir();
  }

  private async pickSaveTarget(defaultPath: string): Promise<string | null> {
    if (this.deps.showSaveDialog) {
      return this.deps.showSaveDialog(defaultPath);
    }
    const focused = BrowserWindow.getFocusedWindow();
    const dialogOpts: Electron.SaveDialogOptions = {
      title: tMain('diagnostics:export.saveDialogTitle'),
      defaultPath,
      filters: [{ name: tMain('diagnostics:export.zipFilterName'), extensions: ['zip'] }],
      properties: ['createDirectory', 'showOverwriteConfirmation'],
    };
    const res = focused
      ? await dialog.showSaveDialog(focused, dialogOpts)
      : await dialog.showSaveDialog(dialogOpts);
    if (res.canceled || !res.filePath) {
      return null;
    }
    return res.filePath;
  }

  private collectLocalDaemonFallback(
    paths: ResolvedVerdorPaths,
    sinceUnixMs: number,
    redactOpts: DiagnosticRedactionOptions,
    pushTextEntry: (
      archivePath: string,
      content: string,
      meta: {
        originalBytes: number;
        truncated: boolean;
        redactionCount: number;
        mtime?: number;
      },
    ) => void,
    warnings: string[],
    archivePrefix = 'daemon',
  ): boolean {
    const daemonLogsDir = path.join(paths.hostDir, 'logs');
    if (
      this.deps.isIsolatedRuntime() &&
      isPathInForbiddenRoots(daemonLogsDir, this.deps.getForbiddenLiveVerdorRoots())
    ) {
      logMainWarn('diagnostics', 'Blocked offline daemon log fallback inside live ~/.verdor root');
      warnings.push('isolated_runtime_blocked_live_daemon_logs');
      return false;
    }

    let remaining = MAX_LOCAL_DAEMON_FALLBACK_BYTES;
    let foundAny = false;
    const candidates = [
      { diskPath: path.join(daemonLogsDir, 'daemon.log'), archivePath: `${archivePrefix}/daemon.log` },
      { diskPath: path.join(daemonLogsDir, 'daemon.log.1'), archivePath: `${archivePrefix}/daemon.1.log` },
    ];

    for (const item of candidates) {
      if (remaining <= 0) {
        break;
      }
      const res = readLocalLogFile(item.diskPath, sinceUnixMs, remaining, redactOpts);
      if (res.warning) {
        warnings.push(`${res.warning}:${item.archivePath}`);
      }
      if (res.content) {
        foundAny = true;
        remaining -= Buffer.byteLength(res.content, 'utf8');
        pushTextEntry(item.archivePath, res.content, {
          originalBytes: res.originalBytes,
          truncated: res.truncated,
          redactionCount: res.redactionCount,
          mtime: res.mtimeMs,
        });
      }
    }
    return foundAny;
  }
}

/**
 * `[Main]` 基于主进程 {@link ConnectionManager} 与可选 {@link DesktopUpdaterService} 构造默认日志导出器。
 */
export function createDesktopLogExporter(
  manager: ConnectionManager,
  updater?: DesktopUpdaterService,
): DesktopLogExporter {
  return new DesktopLogExporter({
    getPaths: () => manager.getPaths(),
    getConnectionState: () => manager.getState(),
    isIsolatedRuntime: () => manager.isIsolatedRuntime(),
    getForbiddenLiveVerdorRoots: () => manager.getForbiddenLiveVerdorRoots(),
    getRecentSidecarExits: () => manager.getRecentSidecarExits(),
    exportDaemonLogsRpc: (req) => manager.getBridge().exportDiagnosticLogs(req),
    getDaemonDiagnosticsRpc: () => manager.getBridge().getDiagnostics(),
    getDaemonIdentityRpc: () => manager.getBridge().getIdentity(),
    listConnectedDevices: () =>
      typeof manager.listDevices === 'function'
        ? manager.listDevices().filter((d) => d.status === 'connected')
        : [],
    exportDaemonLogsForNodeRpc: (nodeId, req) =>
      manager.getBridge().forNode(nodeId).exportDiagnosticLogs(req),
    getDaemonDiagnosticsForNodeRpc: (nodeId) =>
      manager.getBridge().forNode(nodeId).getDiagnostics(),
    getDaemonIdentityForNodeRpc: (nodeId) =>
      manager.getBridge().forNode(nodeId).getIdentity(),
    getUpdaterSnapshot: updater ? () => updater.getState() : undefined,
    getDesktopVersion: () => app.getVersion(),
  });
}

// ==============================
// 私有安全文件读取、格式汇总与原子写盘辅助
// ==============================

interface LocalLogReadResult {
  readonly content: string | null;
  readonly originalBytes: number;
  readonly truncated: boolean;
  readonly redactionCount: number;
  readonly mtimeMs?: number;
  readonly warning?: string;
}

function readLocalLogFile(
  filePath: string,
  sinceUnixMs: number,
  maxBytes: number,
  redactOpts: DiagnosticRedactionOptions,
): LocalLogReadResult {
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(filePath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { content: null, originalBytes: 0, truncated: false, redactionCount: 0 };
    }
    return {
      content: null,
      originalBytes: 0,
      truncated: false,
      redactionCount: 0,
      warning: 'log_stat_failed',
    };
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    return {
      content: null,
      originalBytes: 0,
      truncated: false,
      redactionCount: 0,
      warning: 'skipped_non_regular_log_file',
    };
  }
  if (sinceUnixMs > 0 && stat.mtimeMs > 0 && stat.mtimeMs < sinceUnixMs) {
    return { content: null, originalBytes: stat.size, truncated: false, redactionCount: 0 };
  }
  if (stat.size <= 0 || maxBytes <= 0) {
    return { content: null, originalBytes: stat.size, truncated: false, redactionCount: 0 };
  }

  let rawText: string;
  let truncated = false;
  try {
    const readLen = Math.min(stat.size, maxBytes);
    const startOffset = Math.max(0, stat.size - readLen);
    truncated = startOffset > 0;
    const buf = Buffer.allocUnsafe(readLen);
    const fd = fs.openSync(filePath, 'r');
    try {
      const bytesRead = fs.readSync(fd, buf, 0, readLen, startOffset);
      rawText = buf.subarray(0, bytesRead).toString('utf8');
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return {
      content: null,
      originalBytes: stat.size,
      truncated: false,
      redactionCount: 0,
      warning: 'log_read_failed',
    };
  }

  if (truncated) {
    const nl = rawText.indexOf('\n');
    if (nl >= 0 && nl + 1 < rawText.length) {
      rawText = rawText.slice(nl + 1);
    }
  }

  const filtered = filterDiagnosticLogLinesSince(rawText, sinceUnixMs);
  if (!filtered.trim()) {
    return { content: null, originalBytes: stat.size, truncated: false, redactionCount: 0 };
  }

  const cleaned = sanitizeDiagnosticText(filtered, redactOpts);
  const finalContent = truncated
    ? `${DIAGNOSTIC_LOG_TRUNCATED_BANNER}${cleaned.text}`
    : cleaned.text;

  return {
    content: finalContent,
    originalBytes: stat.size,
    truncated,
    redactionCount: cleaned.redactionCount,
    mtimeMs: Math.round(stat.mtimeMs),
  };
}

function collectBootAndSidecarLogs(
  desktopLogsDir: string,
  sidecarExits: readonly SidecarExitDiagnosticEntry[],
  sinceUnixMs: number,
  redactOpts: DiagnosticRedactionOptions,
): {
  readonly content: string | null;
  readonly originalBytes: number;
  readonly truncated: boolean;
  readonly redactionCount: number;
} {
  const chunks: string[] = [];

  // 1. 读取近期遗留的 daemon-boot-*.log 常规文件。
  try {
    const dirStat = fs.lstatSync(desktopLogsDir);
    if (!dirStat.isSymbolicLink() && dirStat.isDirectory()) {
      const bootFiles: Array<{ fullPath: string; name: string; mtimeMs: number }> = [];
      for (const name of fs.readdirSync(desktopLogsDir)) {
        if (!name.startsWith(BOOT_STDERR_FILE_PREFIX) || !name.endsWith('.log')) {
          continue;
        }
        const fullPath = path.join(desktopLogsDir, name);
        try {
          const st = fs.lstatSync(fullPath);
          if (st.isSymbolicLink() || !st.isFile()) continue;
          if (sinceUnixMs > 0 && st.mtimeMs < sinceUnixMs) continue;
          bootFiles.push({ fullPath, name, mtimeMs: st.mtimeMs });
        } catch {
          // 跳过不可读条目
        }
      }
      bootFiles.sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (const bf of bootFiles.slice(0, MAX_BOOT_STDERR_FILES)) {
        try {
          const text = fs.readFileSync(bf.fullPath, 'utf8').trim();
          if (text) {
            chunks.push(`--- ${bf.name} (${new Date(bf.mtimeMs).toISOString()}) ---\n${text}`);
          }
        } catch {
          // 忽略单文件读取失败
        }
      }
    }
  } catch {
    // desktopLogsDir 不存在时忽略
  }

  // 2. 附加主进程内存中记录的近期 EphemeralSidecar 意外退出 stderr 尾部。
  for (const exit of sidecarExits) {
    if (sinceUnixMs > 0 && exit.timestampUnixMs < sinceUnixMs) {
      continue;
    }
    const header = `[${new Date(exit.timestampUnixMs).toISOString()}] [sidecar-exit] pid=${exit.pid ?? 'null'} code=${exit.code ?? 'null'} signal=${exit.signal ?? 'null'}`;
    chunks.push(exit.stderrTail ? `${header}\n${exit.stderrTail}` : header);
  }

  if (chunks.length === 0) {
    return { content: null, originalBytes: 0, truncated: false, redactionCount: 0 };
  }

  const combined = `${chunks.join('\n\n')}\n`;
  const trimmed = tailTruncateUtf8OnLineBoundary(combined, MAX_BOOT_STDERR_BYTES);
  const cleaned = sanitizeDiagnosticText(trimmed.text, redactOpts);
  const content = trimmed.truncated
    ? `${DIAGNOSTIC_LOG_TRUNCATED_BANNER}${cleaned.text}`
    : cleaned.text;
  return {
    content,
    originalBytes: trimmed.originalBytes,
    truncated: trimmed.truncated,
    redactionCount: cleaned.redactionCount,
  };
}

function formatRendererLogs(
  entries: readonly RendererLogEntry[],
  sinceUnixMs: number,
  redactOpts: DiagnosticRedactionOptions,
): {
  readonly content: string | null;
  readonly originalBytes: number;
  readonly truncated: boolean;
  readonly redactionCount: number;
} {
  if (!entries.length) {
    return { content: null, originalBytes: 0, truncated: false, redactionCount: 0 };
  }
  const lines: string[] = [];
  for (const item of entries) {
    if (!item || typeof item.message !== 'string') continue;
    const tsMs = Number.isFinite(item.timestampUnixMs) ? item.timestampUnixMs : 0;
    if (sinceUnixMs > 0 && tsMs > 0 && tsMs < sinceUnixMs) continue;
    const tsStr = tsMs > 0 ? new Date(tsMs).toISOString() : new Date().toISOString();
    const level = (item.level || 'info').toUpperCase();
    const scope = (item.scope || 'renderer').replace(/[\r\n]+/g, ' ').trim();
    const msg = item.message.replace(/\r\n/g, '\n').trim();
    if (!msg) continue;
    lines.push(`[${tsStr}] [${level}] [${scope}] ${msg}`);
  }
  if (lines.length === 0) {
    return { content: null, originalBytes: 0, truncated: false, redactionCount: 0 };
  }

  const raw = `${lines.join('\n')}\n`;
  const trimmed = tailTruncateUtf8OnLineBoundary(raw, MAX_RENDERER_LOG_BYTES);
  const cleaned = sanitizeDiagnosticText(trimmed.text, redactOpts);
  const content = trimmed.truncated
    ? `${DIAGNOSTIC_LOG_TRUNCATED_BANNER}${cleaned.text}`
    : cleaned.text;
  return {
    content,
    originalBytes: trimmed.originalBytes,
    truncated: trimmed.truncated,
    redactionCount: cleaned.redactionCount,
  };
}

function sanitizeDaemonArchiveFileName(raw: string): string | null {
  const base = raw.trim();
  if (base === 'daemon.log' || base === 'daemon.1.log' || base === 'plugins.log') {
    return base;
  }
  return null;
}

function buildSafeDeviceLogDirSlug(
  preferredName: string,
  fallbackId: string,
  usedSlugs: Set<string>,
): string {
  const sanitize = (raw: string): string =>
    raw
      .trim()
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^[.-]+|[.-]+$/g, '')
      .slice(0, 48);

  const base = sanitize(preferredName) || sanitize(fallbackId) || 'node';
  if (!usedSlugs.has(base)) {
    usedSlugs.add(base);
    return base;
  }
  let suffix = 2;
  while (usedSlugs.has(`${base}-${suffix}`)) {
    suffix += 1;
  }
  const unique = `${base}-${suffix}`;
  usedSlugs.add(unique);
  return unique;
}

function collectLocalHomeDirs(pathsHomeDir: string): string[] {
  const dirs: string[] = [];
  if (pathsHomeDir?.trim()) dirs.push(pathsHomeDir.trim());
  const osHome = os.homedir();
  if (osHome?.trim()) dirs.push(osHome.trim());
  return dirs;
}

function assertSafeOutputTarget(targetPath: string): void {
  try {
    const stat = fs.lstatSync(targetPath);
    if (stat.isSymbolicLink()) {
      throw new Error(`[DIAGNOSTICS_TARGET_SYMLINK] ${tMain('diagnostics:export.errors.targetSymlink')}`);
    }
    if (stat.isDirectory()) {
      throw new Error(`[DIAGNOSTICS_TARGET_IS_DIR] ${tMain('diagnostics:export.errors.targetIsDir')}`);
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return;
    }
    throw err;
  }
}

function buildLocalizedDiagnosticSummary(input: {
  readonly exportedAt: string;
  readonly locale: string;
  readonly timeRange: string;
  readonly daemonLogSource: 'rpc' | 'local_disk_fallback' | 'skipped' | 'unavailable';
  readonly partial: boolean;
  readonly totalRedactionCount: number;
  readonly maskHomeDir: boolean;
  readonly warnings: readonly string[];
  readonly sources: readonly DiagnosticSourceSummary[];
}): string {
  const header = tMain('diagnostics:export.summaryHeader');
  const intro = tMain('diagnostics:export.summaryIntro');
  const lines: string[] = [
    header,
    '='.repeat(Math.max(header.length, 32)),
    intro,
    '',
    `- ${tMain('diagnostics:export.fieldExportedAt')}: ${input.exportedAt}`,
    `- ${tMain('diagnostics:export.fieldRuntime')}: ${tMain('diagnostics:export.runtimeElectron')}`,
    `- ${tMain('diagnostics:export.fieldLocale')}: ${input.locale}`,
    `- ${tMain('diagnostics:export.fieldTimeRange')}: ${input.timeRange}`,
    `- ${tMain('diagnostics:export.fieldDaemonLogSource')}: ${tMain(`diagnostics:export.daemonSource.${input.daemonLogSource}`)}`,
    `- ${tMain('diagnostics:export.fieldPartial')}: ${tMain(input.partial ? 'diagnostics:export.statusPartial' : 'diagnostics:export.statusComplete')}`,
    `- ${tMain('diagnostics:export.fieldRedactionCount')}: ${input.totalRedactionCount}`,
    `- ${tMain('diagnostics:export.fieldMaskHomeDir')}: ${tMain(input.maskHomeDir ? 'diagnostics:export.yes' : 'diagnostics:export.no')}`,
    `- ${tMain('diagnostics:export.fieldWarnings')}: ${input.warnings.length > 0 ? input.warnings.join(', ') : tMain('diagnostics:export.none')}`,
    '',
    `${tMain('diagnostics:export.fieldIncludedFiles')} (${input.sources.length}):`,
  ];

  if (input.sources.length === 0) {
    lines.push(`  - ${tMain('diagnostics:export.none')}`);
  } else {
    for (const src of input.sources) {
      const tags: string[] = [`${src.bytes} B`];
      if (src.truncated) {
        tags.push(tMain('diagnostics:export.truncatedTag'));
      }
      if (src.redactionCount > 0) {
        tags.push(tMain('diagnostics:export.redactionsInline', { count: src.redactionCount }));
      }
      lines.push(`  - ${src.path} (${tags.join(', ')})`);
    }
  }

  return `${lines.join('\n')}\n`;
}

function writeArchiveAtomically(targetPath: string, bytes: Uint8Array): void {
  const parentDir = path.dirname(targetPath);
  const tmpName = `.verdor-logs-${process.pid}-${crypto.randomBytes(6).toString('hex')}.tmp`;
  const tmpPath = path.join(parentDir, tmpName);
  try {
    fs.writeFileSync(tmpPath, bytes, { mode: 0o600 });
    fs.renameSync(tmpPath, targetPath);
    if (process.platform !== 'win32') {
      try {
        fs.chmodSync(targetPath, 0o600);
      } catch {
        // 忽略非致命权限调整失败
      }
    }
  } catch (err) {
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // 忽略临时文件清理失败
    }
    throw err;
  }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, code: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`[${code}] operation timed out`)), timeoutMs);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer !== null) {
      clearTimeout(timer);
    }
  });
}
