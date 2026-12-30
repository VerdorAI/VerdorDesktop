/**
 * `[Renderer]` 节点运行状态、健康巡检项与只读脱敏诊断信息视图（`spec/0007`、`design/0077`）。
 */

import * as React from 'react';
import { presentError } from '@/lib/presentError';
import { Activity, Check, CheckCircle2, Copy, Download, RefreshCw, XCircle } from 'lucide-react';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import type {
  GetDiagnosticsResponse__Output,
  GetIdentityResponse__Output,
} from '@shared/types/index';
import { AsyncActionButton, EmptyState, KeyValueTable, type KeyValueRow } from '@/components/common';
import { Button } from '@/components/ui/button';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import {
  projectDeviceToConnectionState,
  useConnectionStore,
} from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出属性契约与节点诊断视图
// ==============================

/**
 * {@link DiagnosticsView} 组件的输入属性。
 */
export interface DiagnosticsViewProps {
  /** 可选定向诊断的目标设备 ID（缺省回落当前聚焦设备）。 */
  targetNodeId?: string | null;
  /** 附加到最外层诊断容器的样式类名。 */
  className?: string;
}

/**
 * `[Renderer]` 节点运行状态、内核 Epoch、路径配置、健康巡检项与诊断包导出视图。
 *
 * @remarks
 * - 组件挂载后自动并发请求 `client.forNode(effectiveNodeId).getDiagnostics()` 与 `getIdentity()`；
 *   其中 `getIdentity()` 采用 `.catch(() => null)` 容错降级，保证即便对端节点未暴露身份接口
 *   也不影响核心健康检查结果呈现；
 * - 导出的诊断 JSON 仅收录运行态标识、连接握手摘要、UI 偏好与路径巡检信息，绝不包含任何
 *   模型或鉴权明文密钥；在受限宿主的非安全上下文中剪贴板写入失败将被静默忽略。
 */
export const DiagnosticsView: React.FC<DiagnosticsViewProps> = ({
  targetNodeId,
  className,
}) => {
  const { t } = useAppTranslation('diagnostics');
  const fallbackConnection = useConnectionStore((s) => s.connection);
  const devicesById = useConnectionStore((s) => s.devicesById);
  const focusedNodeId = useConnectionStore((s) => s.focusedNodeId);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const theme = useUiStore((s) => s.theme);
  const motionMode = useUiStore((s) => s.motionMode);
  const setDiagnosticsModalOpen = useUiStore((s) => s.setDiagnosticsModalOpen);
  const setExportLogsModalOpen = useUiStore((s) => s.setExportLogsModalOpen);

  const effectiveNodeId = React.useMemo(() => {
    const explicit = targetNodeId?.trim() || '';
    if (explicit && explicit !== 'default' && explicit !== 'all') {
      return explicit;
    }
    return focusedNodeId || activeNodeId || null;
  }, [activeNodeId, focusedNodeId, targetNodeId]);

  const connection = React.useMemo(() => {
    if (effectiveNodeId && devicesById[effectiveNodeId]) {
      return projectDeviceToConnectionState(
        devicesById[effectiveNodeId],
        fallbackConnection.clientId,
      );
    }
    return fallbackConnection;
  }, [devicesById, effectiveNodeId, fallbackConnection]);

  const [diagnostics, setDiagnostics] = React.useState<GetDiagnosticsResponse__Output | null>(null);
  const [identity, setIdentity] = React.useState<GetIdentityResponse__Output | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);

  const capabilities = getPlatformCapabilities();

  const loadDiagnostics = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const baseClient = getVerdorClient();
      const forNode = baseClient.forNode as ((nodeId: string) => VerdorClient) | undefined;
      const client =
        effectiveNodeId && typeof forNode === 'function'
          ? forNode.call(baseClient, effectiveNodeId)
          : baseClient;
      const [diag, ident] = await Promise.all([
        client.getDiagnostics(),
        client.getIdentity().catch(() => null),
      ]);
      setDiagnostics(diag);
      setIdentity(ident);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [effectiveNodeId]);

  React.useEffect(() => {
    void loadDiagnostics();
  }, [loadDiagnostics]);

  const diagnosticBundle = React.useMemo(
    () => ({
      exportedAt: new Date().toISOString(),
      runtime: capabilities.runtime,
      uiPreferences: { theme, motionMode },
      connection: {
        status: connection.status,
        mode: connection.mode,
        transportLabel: connection.transportLabel,
        endpointAddress: connection.endpointAddress,
        clientId: connection.clientId,
        latencyMs: connection.latencyMs ?? null,
        reconnecting: Boolean(connection.reconnecting),
        reconnectAttempt: connection.reconnectAttempt ?? 0,
        lastPingUnixMs: connection.lastPingUnixMs ?? null,
        handshake: connection.handshake,
      },
      identity,
      diagnostics,
    }),
    [capabilities.runtime, connection, diagnostics, identity, motionMode, theme],
  );

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(diagnosticBundle, null, 2));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // 在无剪贴板权限或非安全上下文的环境中静默降级，不弹出打断式错误。
    }
  };

  const rows = React.useMemo<KeyValueRow[]>(() => {
    const hs = connection.handshake;
    return [
      {
        key: 'daemon-id',
        label: 'Daemon ID',
        value: identity?.daemonId || hs?.daemonId || '—',
        copyValue: identity?.daemonId || hs?.daemonId || undefined,
      },
      {
        key: 'daemon-epoch',
        label: 'Daemon Epoch',
        value: hs?.daemonEpoch || '—',
        copyValue: hs?.daemonEpoch || undefined,
      },
      {
        key: 'daemon-version',
        label: t('view.rows.daemonVersionLabel'),
        value: hs
          ? `${hs.daemonVersion || 'dev'} · protocol v${hs.protocolVersion}`
          : t('view.rows.notHandshaked'),
      },
      {
        key: 'runtime-env',
        label: t('view.rows.runtimeEnvLabel'),
        value: capabilities.runtime,
      },
      {
        key: 'daemon-dir',
        label: t('view.rows.daemonDirLabel'),
        value: diagnostics?.daemonDir || '—',
        copyValue: diagnostics?.daemonDir || undefined,
      },
      {
        key: 'socket-path',
        label: t('view.rows.socketPathLabel'),
        value: diagnostics?.socketPath || connection.endpointAddress || '—',
        copyValue: diagnostics?.socketPath || connection.endpointAddress || undefined,
      },
      {
        key: 'db-path',
        label: t('view.rows.dbPathLabel'),
        value: diagnostics?.databasePath
          ? `${diagnostics.databasePath} (${diagnostics.databaseOk ? t('view.rows.dbOk') : t('view.rows.dbError')})`
          : '—',
        copyValue: diagnostics?.databasePath || undefined,
      },
      {
        key: 'cert-sha',
        label: t('view.rows.certShaLabel'),
        value: identity?.directCertSha256 || t('view.rows.notEnabled'),
        copyValue: identity?.directCertSha256 || undefined,
      },
    ];
  }, [capabilities.runtime, connection, diagnostics, identity, t]);

  return (
    <div data-slot="diagnostics-view" className={cn('space-y-4', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-[14px] font-medium text-foreground">{t('view.title')}</h3>
          <p className="text-[12.5px] text-muted-foreground">
            {t('view.description')}
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            variant="outline"
            size="sm"
            data-slot="diagnostics-open-task-manager-btn"
            onClick={() => {
              setDiagnosticsModalOpen(false);
              void getVerdorClient()
                .openTaskManager?.(effectiveNodeId ?? undefined)
                .catch(() => {});
            }}
          >
            <Activity className="size-3.5" strokeWidth={1.75} />
            {t('view.openTaskManager')}
          </Button>
          <Button
            variant="default"
            size="sm"
            data-slot="diagnostics-export-logs-btn"
            onClick={() => {
              setDiagnosticsModalOpen(false);
              setExportLogsModalOpen(true);
            }}
          >
            <Download className="size-3.5" strokeWidth={1.75} />
            {t('view.exportLogs')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            data-slot="diagnostics-copy-btn"
            onClick={() => void handleCopyJson()}
          >
            {copied ? (
              <Check className="size-3.5 text-emphasis" strokeWidth={1.75} />
            ) : (
              <Copy className="size-3.5" strokeWidth={1.75} />
            )}
            {copied ? t('view.copiedDiagnostics') : t('view.copyDiagnostics')}
          </Button>
          <AsyncActionButton
            variant="outline"
            size="sm"
            loading={loading}
            loadingText={t('view.refreshing')}
            onClick={loadDiagnostics}
          >
            <RefreshCw className="size-3.5" strokeWidth={1.75} />
            {t('view.refresh')}
          </AsyncActionButton>
        </div>
      </div>

      {error ? (
        <div className="rounded-lg border border-destructive/35 bg-destructive/8 px-3.5 py-2.5 text-[12.5px] text-destructive">
          {t('view.fetchFailed', { message: presentError(error).message })}
        </div>
      ) : null}

      <KeyValueTable items={rows} />

      {diagnostics && diagnostics.checks.length > 0 ? (
        <div className="space-y-2">
          <div className="text-[12.5px] font-medium text-muted-foreground">
            {t('view.healthChecksHeading')}<span className="font-mono tabular">{diagnostics.checks.length}</span>{t('view.healthChecksClosing')}
          </div>
          <div className="divide-y divide-border rounded-lg border border-border bg-card">
            {diagnostics.checks.map((check) => {
              const ok =
                check.status.toLowerCase() === 'ok' ||
                check.status.toLowerCase() === 'pass' ||
                check.status.toLowerCase() === 'healthy';
              return (
                <div
                  key={check.name}
                  className="flex items-start justify-between gap-3 px-4 py-2.5 text-[12.5px]"
                >
                  <div className="flex min-w-0 items-start gap-2">
                    {ok ? (
                      <CheckCircle2
                        className="mt-0.5 size-3.5 shrink-0 text-emphasis"
                        strokeWidth={1.75}
                      />
                    ) : (
                      <XCircle
                        className="mt-0.5 size-3.5 shrink-0 text-amber"
                        strokeWidth={1.75}
                      />
                    )}
                    <div className="min-w-0">
                      <div className="font-medium text-foreground">{check.name}</div>
                      {check.message ? (
                        <div className="mt-0.5 text-[12px] text-muted-foreground">
                          {check.message}
                        </div>
                      ) : null}
                    </div>
                  </div>
                  <span className="shrink-0 font-mono text-[11.5px] text-muted-foreground">
                    {check.status}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      ) : !loading && !diagnostics ? (
        <EmptyState
          compact
          bordered
          title={t('view.emptyTitle')}
          description={t('view.emptyDescription')}
        />
      ) : null}
    </div>
  );
};
DiagnosticsView.displayName = 'DiagnosticsView';
