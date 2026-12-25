/**
 * `[Renderer/Web]` 纯静态 Web SPA 诊断日志脱敏收集与浏览器原生 `.zip` 下载桥接（`design/0077`）。
 *
 * @remarks
 * - 零新增第三方依赖：复用共享 {@link buildZipArchive}，优先调用浏览器原生
 *   `CompressionStream('deflate-raw')` 执行 DEFLATE 压缩，受限环境自动降级为 STORE；
 * - 已连远端节点时经 `verdor.core.v1.ConfigService/ExportDiagnosticLogs` 拉取脱敏服务与插件日志，
 *   连接旧版或远端超时自动优雅降级为部分导出；
 * - 桌面独占方法 `openLogsDir` / `revealLastExport` 显式抛出 {@link UnsupportedInWebRuntimeError}。
 */

import type {
  DesktopDiagnosticsBridge,
  DiagnosticSourceSummary,
  ExportDiagnosticLogsOptions,
  ExportDiagnosticLogsResult,
  RendererLogEntry,
} from '@shared/contracts/apis/diagnostics';
import {
  DIAGNOSTIC_LOG_TRUNCATED_BANNER,
  buildDiagnosticArchiveFileName,
  buildZipArchive,
  resolveSinceUnixMs,
  sanitizeDiagnosticText,
  sanitizeDiagnosticValue,
  tailTruncateUtf8OnLineBoundary,
  type DiagnosticRedactionOptions,
  type ZipEntryInput,
} from '@shared/diagnostics';
import type {
  ConnectionState,
  ExportDiagnosticLogsRequest,
  ExportDiagnosticLogsResponse__Output,
  GetDiagnosticsResponse__Output,
  GetIdentityResponse__Output,
} from '@shared/types/index';
import {
  getActiveRendererLocale,
  initRendererI18n,
  rendererI18n,
} from '@/i18n';
import { UnsupportedInWebRuntimeError } from '../capabilities';

// ==============================
// 导出纯 Web 诊断日志桥接依赖与实现
// ==============================

const MAX_WEB_DAEMON_TOTAL_BYTES = 4 * 1024 * 1024;
const MAX_WEB_RENDERER_LOG_BYTES = 512 * 1024;

/** 多设备并行池下单个目标节点的诊断日志采集句柄（`design/0082`）。 */
export interface WebDiagnosticsNodeHandle {
  readonly nodeId: string;
  readonly alias?: string;
  readonly getConnectionState: () => ConnectionState;
  readonly isConnected: () => boolean;
  readonly exportDaemonLogsRpc: (
    req: ExportDiagnosticLogsRequest,
  ) => Promise<ExportDiagnosticLogsResponse__Output>;
  readonly getDaemonDiagnosticsRpc: () => Promise<GetDiagnosticsResponse__Output>;
  readonly getDaemonIdentityRpc: () => Promise<GetIdentityResponse__Output>;
}

/** {@link WebDiagnosticsBridge} 构造依赖。 */
export interface WebDiagnosticsBridgeDeps {
  readonly getConnectionState: () => ConnectionState;
  readonly isConnected: () => boolean;
  readonly exportDaemonLogsRpc: (
    req: ExportDiagnosticLogsRequest,
  ) => Promise<ExportDiagnosticLogsResponse__Output>;
  readonly getDaemonDiagnosticsRpc: () => Promise<GetDiagnosticsResponse__Output>;
  readonly getDaemonIdentityRpc: () => Promise<GetIdentityResponse__Output>;
  /** 可选：多设备并行池下按 `targetNodeIds` 或全部已连节点返回目标采集句柄列表。 */
  readonly resolveTargetNodes?: (
    targetNodeIds?: readonly string[],
  ) => readonly WebDiagnosticsNodeHandle[];
  readonly triggerDownload?: (fileName: string, bytes: Uint8Array) => void;
  readonly now?: () => Date;
}

/**
 * `[Renderer/Web]` 纯 Web 运行时诊断日志导出实现。
 */
export class WebDiagnosticsBridge implements DesktopDiagnosticsBridge {
  private readonly deps: WebDiagnosticsBridgeDeps;

  constructor(deps: WebDiagnosticsBridgeDeps) {
    this.deps = deps;
  }

  public async exportLogs(
    options: ExportDiagnosticLogsOptions,
  ): Promise<ExportDiagnosticLogsResult> {
    const nowDate = this.deps.now ? this.deps.now() : new Date();
    const nowMs = nowDate.getTime();
    const sinceUnixMs = resolveSinceUnixMs(options.timeRange, nowMs);
    const redactOpts: DiagnosticRedactionOptions = {
      maskHomeDir: Boolean(options.maskHomeDir),
    };

    const entries: ZipEntryInput[] = [];
    const includedSources: DiagnosticSourceSummary[] = [];
    const warnings: string[] = [];
    let totalRedactionCount = 0;
    let partial = false;
    let daemonLogSource: 'rpc' | 'skipped' | 'unavailable' = 'skipped';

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
      const byteLength = new TextEncoder().encode(content).byteLength;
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

    // 1. 网页端渲染层近期日志。
    if (options.includeAppLogs) {
      const rendererSummary = formatWebRendererLogs(
        options.rendererLogs ?? [],
        sinceUnixMs,
        redactOpts,
      );
      if (rendererSummary.content) {
        pushTextEntry('web/renderer.log', rendererSummary.content, {
          originalBytes: rendererSummary.originalBytes,
          truncated: rendererSummary.truncated,
          redactionCount: rendererSummary.redactionCount,
        });
      }
    }

    // 2. 已连远端节点时经 Connect-Web 拉取脱敏服务日志与插件日志（支持多设备分目录采集）。
    const resolvedNodes = this.deps.resolveTargetNodes?.(options.targetNodeIds) ?? [];
    const useMultiNodeLayout =
      resolvedNodes.length > 1 ||
      (Boolean(options.targetNodeIds && options.targetNodeIds.length > 1) && resolvedNodes.length > 0);
    const activeTargetHandles: readonly WebDiagnosticsNodeHandle[] =
      resolvedNodes.length > 0
        ? resolvedNodes
        : [
            {
              nodeId: this.deps.getConnectionState().handshake?.daemonId || 'default',
              getConnectionState: this.deps.getConnectionState,
              isConnected: this.deps.isConnected,
              exportDaemonLogsRpc: this.deps.exportDaemonLogsRpc,
              getDaemonDiagnosticsRpc: this.deps.getDaemonDiagnosticsRpc,
              getDaemonIdentityRpc: this.deps.getDaemonIdentityRpc,
            },
          ];

    let daemonRpcResp: ExportDiagnosticLogsResponse__Output | null = null;
    let fallbackDiagnostics: GetDiagnosticsResponse__Output | null = null;
    let identityResp: GetIdentityResponse__Output | null = null;
    const perNodeDiagnosticSnapshots: Array<Record<string, unknown>> = [];

    if (options.includeServiceLogs || options.includePluginLogs || options.includeDiagnostics) {
      let anyRpcSucceeded = false;
      let anyConnected = false;

      for (const handle of activeTargetHandles) {
        const nodeConnected = handle.isConnected();
        const nodeConn = handle.getConnectionState();
        const dirName = useMultiNodeLayout
          ? `daemon-${sanitizeArchiveDirSegment(handle.alias || nodeConn.handshake?.hostname || handle.nodeId)}`
          : 'daemon';
        if (!nodeConnected) {
          if (options.includeServiceLogs || options.includePluginLogs) {
            partial = true;
            warnings.push(
              useMultiNodeLayout
                ? `node_${sanitizeArchiveDirSegment(handle.nodeId)}_not_connected`
                : 'web_not_connected_daemon_logs_unavailable',
            );
          }
          continue;
        }
        anyConnected = true;

        const [rpcRes, identRes] = await Promise.allSettled([
          options.includeServiceLogs || options.includePluginLogs
            ? handle.exportDaemonLogsRpc({
                sinceUnixMs,
                maxTotalBytes: MAX_WEB_DAEMON_TOTAL_BYTES,
                includePluginLogs: Boolean(options.includePluginLogs),
                includeDiagnostics: Boolean(options.includeDiagnostics),
                maskHomeDir: Boolean(options.maskHomeDir),
              })
            : Promise.resolve(null),
          options.includeDiagnostics
            ? handle.getDaemonIdentityRpc()
            : Promise.resolve(null),
        ]);

        const nodeIdent = identRes.status === 'fulfilled' ? identRes.value : null;
        if (!identityResp && nodeIdent) {
          identityResp = nodeIdent;
        }

        let nodeRpcResp: ExportDiagnosticLogsResponse__Output | null = null;
        let nodeFallbackDiag: GetDiagnosticsResponse__Output | null = null;

        if (rpcRes.status === 'fulfilled' && rpcRes.value) {
          nodeRpcResp = rpcRes.value;
          if (!daemonRpcResp) daemonRpcResp = nodeRpcResp;
          anyRpcSucceeded = true;
          for (const w of nodeRpcResp.warnings ?? []) {
            if (w) warnings.push(`daemon:${w}`);
          }
          const serverTotal = Number(nodeRpcResp.totalRedactionCount ?? 0);
          for (const f of nodeRpcResp.files ?? []) {
            const safeBase = sanitizeDaemonFileBase(f.name);
            if (!safeBase || !f.content) continue;
            const clientPass = sanitizeDiagnosticText(f.content, redactOpts);
            const count = Number(f.redactionCount ?? 0) + clientPass.redactionCount;
            pushTextEntry(`${dirName}/${safeBase}`, clientPass.text, {
              originalBytes: Number(
                f.originalBytes ?? new TextEncoder().encode(clientPass.text).byteLength,
              ),
              truncated: Boolean(f.truncated),
              redactionCount: count,
              mtime: Number(f.modifiedUnixMs ?? 0) || nowMs,
            });
          }
          const filesServerHits = (nodeRpcResp.files ?? []).reduce(
            (sum, f) => sum + Number(f.redactionCount ?? 0),
            0,
          );
          if (serverTotal > filesServerHits) {
            totalRedactionCount += serverTotal - filesServerHits;
          }
        } else if (rpcRes.status === 'rejected') {
          partial = true;
          const msg = rpcRes.reason instanceof Error ? rpcRes.reason.message : String(rpcRes.reason);
          warnings.push(
            /UNIMPLEMENTED/i.test(msg)
              ? 'remote_daemon_export_unimplemented'
              : 'remote_daemon_logs_unavailable',
          );
        }

        if (options.includeDiagnostics && !nodeRpcResp?.diagnostics) {
          try {
            nodeFallbackDiag = await handle.getDaemonDiagnosticsRpc();
            if (!fallbackDiagnostics) fallbackDiagnostics = nodeFallbackDiag;
          } catch {
            warnings.push('daemon_diagnostics_unavailable');
          }
        }

        if (useMultiNodeLayout) {
          perNodeDiagnosticSnapshots.push({
            nodeId: handle.nodeId,
            alias: handle.alias ?? '',
            connection: {
              status: nodeConn.status,
              mode: nodeConn.mode,
              transportLabel: nodeConn.transportLabel,
              endpointAddress: nodeConn.endpointAddress,
              connectedAtUnixMs: nodeConn.connectedAtUnixMs,
              latencyMs: nodeConn.latencyMs ?? null,
              handshake: nodeConn.handshake,
              error: nodeConn.error,
            },
            identity: nodeIdent,
            diagnostics: nodeRpcResp?.diagnostics ?? nodeFallbackDiag,
          });
        }
      }

      if (anyRpcSucceeded) {
        daemonLogSource = 'rpc';
      } else if (options.includeServiceLogs || options.includePluginLogs) {
        daemonLogSource = 'unavailable';
        if (!anyConnected) {
          partial = true;
        }
      }
    }

    // 3. 脱敏环境与连接摘要。
    if (options.includeDiagnostics) {
      const primaryHandle = activeTargetHandles[0];
      const conn = primaryHandle
        ? primaryHandle.getConnectionState()
        : this.deps.getConnectionState();
      const rawDoc = {
        exportedAt: nowDate.toISOString(),
        runtime: 'web',
        browser: {
          userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
          language: typeof navigator !== 'undefined' ? navigator.language : 'unknown',
          origin: typeof window !== 'undefined' ? window.location.origin : 'unknown',
        },
        connection: {
          status: conn.status,
          mode: conn.mode,
          transportLabel: conn.transportLabel,
          endpointAddress: conn.endpointAddress,
          clientId: conn.clientId,
          connectedAtUnixMs: conn.connectedAtUnixMs,
          latencyMs: conn.latencyMs ?? null,
          reconnecting: Boolean(conn.reconnecting),
          reconnectAttempt: conn.reconnectAttempt ?? 0,
          lastPingUnixMs: conn.lastPingUnixMs ?? null,
          handshake: conn.handshake,
          error: conn.error,
        },
        ...(perNodeDiagnosticSnapshots.length > 0 ? { nodes: perNodeDiagnosticSnapshots } : {}),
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
        uiPreferences: options.uiPreferences ?? null,
      };
      const sanitized = sanitizeDiagnosticValue(rawDoc, redactOpts);
      const docText = `${JSON.stringify(sanitized.value, null, 2)}\n`;
      pushTextEntry('diagnostics.json', docText, {
        originalBytes: new TextEncoder().encode(docText).byteLength,
        truncated: false,
        redactionCount: sanitized.redactionCount,
      });
    }

    const activeLocale = getActiveRendererLocale();
    if (!rendererI18n.isInitialized || !rendererI18n.hasResourceBundle(activeLocale, 'diagnostics')) {
      await initRendererI18n({ preference: activeLocale });
    }
    const summaryText = buildWebLocalizedDiagnosticSummary({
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
      runtime: 'web',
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

    const deflateRaw = createBrowserRawDeflate();
    const zipBytes = await buildZipArchive(finalEntries, deflateRaw ? { deflateRaw } : {});
    const fileName = buildDiagnosticArchiveFileName(nowDate);
    const downloadFn = this.deps.triggerDownload ?? triggerBrowserZipDownload;
    downloadFn(fileName, zipBytes);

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

  public async openLogsDir(): Promise<void> {
    throw new UnsupportedInWebRuntimeError('diagnostics.openLogsDir');
  }

  public async revealLastExport(): Promise<void> {
    throw new UnsupportedInWebRuntimeError('diagnostics.revealLastExport');
  }
}

// ==============================
// 私有浏览器压缩、下载与格式化辅助
// ==============================

function sanitizeDaemonFileBase(raw: string): string | null {
  const base = raw.trim();
  if (base === 'daemon.log' || base === 'daemon.1.log' || base === 'plugins.log') {
    return base;
  }
  return null;
}

function sanitizeArchiveDirSegment(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || 'node';
}

function formatWebRendererLogs(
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
    const ts = tsMs > 0 ? new Date(tsMs).toISOString() : new Date().toISOString();
    const level = (item.level || 'info').toUpperCase();
    const scope = (item.scope || 'renderer').replace(/[\r\n]+/g, ' ').trim();
    const msg = item.message.replace(/\r\n/g, '\n').trim();
    if (!msg) continue;
    lines.push(`[${ts}] [${level}] [${scope}] ${msg}`);
  }
  if (!lines.length) {
    return { content: null, originalBytes: 0, truncated: false, redactionCount: 0 };
  }
  const raw = `${lines.join('\n')}\n`;
  const trimmed = tailTruncateUtf8OnLineBoundary(raw, MAX_WEB_RENDERER_LOG_BYTES);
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

function createBrowserRawDeflate(): ((data: Uint8Array) => Promise<Uint8Array>) | undefined {
  if (typeof CompressionStream === 'undefined') {
    return undefined;
  }
  return async (data: Uint8Array) => {
    const stream = new CompressionStream('deflate-raw');
    const writer = stream.writable.getWriter();
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    void writer.write(copy).then(() => writer.close());
    const resp = new Response(stream.readable);
    const buf = await resp.arrayBuffer();
    return new Uint8Array(buf);
  };
}

function buildWebLocalizedDiagnosticSummary(input: {
  readonly exportedAt: string;
  readonly locale: string;
  readonly timeRange: string;
  readonly daemonLogSource: 'rpc' | 'skipped' | 'unavailable';
  readonly partial: boolean;
  readonly totalRedactionCount: number;
  readonly maskHomeDir: boolean;
  readonly warnings: readonly string[];
  readonly sources: readonly DiagnosticSourceSummary[];
}): string {
  const t = (key: string, params?: Record<string, unknown>) =>
    rendererI18n.t(key, { lng: input.locale, ...(params ?? {}) });
  const header = t('diagnostics:export.summaryHeader');
  const intro = t('diagnostics:export.summaryIntro');
  const lines: string[] = [
    header,
    '='.repeat(Math.max(header.length, 32)),
    intro,
    '',
    `- ${t('diagnostics:export.fieldExportedAt')}: ${input.exportedAt}`,
    `- ${t('diagnostics:export.fieldRuntime')}: ${t('diagnostics:export.runtimeWeb')}`,
    `- ${t('diagnostics:export.fieldLocale')}: ${input.locale}`,
    `- ${t('diagnostics:export.fieldTimeRange')}: ${input.timeRange}`,
    `- ${t('diagnostics:export.fieldDaemonLogSource')}: ${t(`diagnostics:export.daemonSource.${input.daemonLogSource}`)}`,
    `- ${t('diagnostics:export.fieldPartial')}: ${t(input.partial ? 'diagnostics:export.statusPartial' : 'diagnostics:export.statusComplete')}`,
    `- ${t('diagnostics:export.fieldRedactionCount')}: ${input.totalRedactionCount}`,
    `- ${t('diagnostics:export.fieldMaskHomeDir')}: ${t(input.maskHomeDir ? 'diagnostics:export.yes' : 'diagnostics:export.no')}`,
    `- ${t('diagnostics:export.fieldWarnings')}: ${input.warnings.length > 0 ? input.warnings.join(', ') : t('diagnostics:export.none')}`,
    '',
    `${t('diagnostics:export.fieldIncludedFiles')} (${input.sources.length}):`,
  ];

  if (input.sources.length === 0) {
    lines.push(`  - ${t('diagnostics:export.none')}`);
  } else {
    for (const src of input.sources) {
      const tags: string[] = [`${src.bytes} B`];
      if (src.truncated) {
        tags.push(t('diagnostics:export.truncatedTag'));
      }
      if (src.redactionCount > 0) {
        tags.push(t('diagnostics:export.redactionsInline', { count: src.redactionCount }));
      }
      lines.push(`  - ${src.path} (${tags.join(', ')})`);
    }
  }

  return `${lines.join('\n')}\n`;
}

function triggerBrowserZipDownload(fileName: string, bytes: Uint8Array): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    return;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: 'application/zip' });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = fileName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 5_000);
}
