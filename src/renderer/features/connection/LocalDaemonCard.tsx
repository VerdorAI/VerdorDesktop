/**
 * `[Renderer]` 本机守护进程（常驻后台服务 / 随应用临时边车）探活与连接卡片（`design/0001`、`design/0036`、`spec/0002`）。
 */

import * as React from 'react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { connectionDiagnostic } from '@/lib/presentError';
import { Check, Copy, RefreshCw, TerminalSquare, Zap } from 'lucide-react';
import type { DaemonBootstrapState } from '@shared/contracts/desktop-api';
import { AsyncActionButton, StatusIndicator } from '@/components/common';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform';
import type { PlatformCapabilities } from '@/platform/capabilities';
import { useConnectionStore } from '@/stores/connection.store';
import { DaemonBootstrapBanner } from './DaemonBootstrapBanner';

// ==============================
// 导出属性契约与本机守护卡片组件
// ==============================

/**
 * {@link LocalDaemonCard} 组件的输入属性。
 */
export interface LocalDaemonCardProps {
  /** 当前宿主运行态平台能力矩阵，用于门控本机服务探测与随应用模式卡片可见性。 */
  capabilities: PlatformCapabilities;
  /** 本机服务连接并握手成功后的回调，参数为活跃节点 ID。 */
  onConnected?: (nodeId: string) => void;
  /** 附加到卡片组外层容器的样式类名。 */
  className?: string;
}

/**
 * `[Renderer]` 本机服务连接卡片（覆盖后台常驻运行与随应用启动与退出两种模式）。
 *
 * @remarks
 * 受 `capabilities` 严格门控：
 * - 当 `canProbeLocalDaemon` 与 `canSpawnSidecar` 均为 `false`（如纯静态 Web 环境）时直接返回 `null`；
 * - 若支持 `canProbeLocalDaemon` 且尚无探活结果，组件挂载后会自动发起一次静默本机服务探测。
 */
export const LocalDaemonCard: React.FC<LocalDaemonCardProps> = ({
  capabilities,
  onConnected,
  className,
}) => {
  const { t } = useAppTranslation('nav');
  const connection = useConnectionStore((s) => s.connection);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const probeResult = useConnectionStore((s) => s.probeResult);
  const probingLocal = useConnectionStore((s) => s.probingLocal);
  const probeLocalDaemon = useConnectionStore((s) => s.probeLocalDaemon);
  const connect = useConnectionStore((s) => s.connect);

  const [autoStart, setAutoStart] = React.useState(true);
  const [localError, setLocalError] = React.useState<string | null>(null);
  const [lastFailedAction, setLastFailedAction] = React.useState<
    'probe' | 'persistent' | 'ephemeral' | null
  >(null);
  const [copyState, setCopyState] = React.useState<'idle' | 'copied' | 'failed'>('idle');
  const [bootstrapState, setBootstrapState] = React.useState<DaemonBootstrapState | null>(null);
  const [selectBinaryError, setSelectBinaryError] = React.useState<string | null>(null);
  const autoProbedRef = React.useRef(false);

  const updater = React.useMemo(() => {
    try {
      return getVerdorClient().updater;
    } catch {
      return undefined;
    }
  }, []);

  React.useEffect(() => {
    if (!updater) {
      return;
    }
    let mounted = true;
    void updater
      .getUpdateState()
      .then((snap) => {
        if (mounted) {
          setBootstrapState(snap.bootstrap);
        }
      })
      .catch(() => {});
    const unsub = updater.onUpdateStateChanged((snap) => {
      if (mounted) {
        setBootstrapState(snap.bootstrap);
      }
    });
    return () => {
      mounted = false;
      unsub();
    };
  }, [updater]);

  React.useEffect(() => {
    if (!capabilities.canProbeLocalDaemon) {
      autoProbedRef.current = false;
      return;
    }
    if (!probeResult && !probingLocal && !autoProbedRef.current) {
      autoProbedRef.current = true;
      void probeLocalDaemon().catch(() => {});
    }
  }, [capabilities.canProbeLocalDaemon, probeLocalDaemon, probeResult, probingLocal]);

  if (!capabilities.canProbeLocalDaemon && !capabilities.canSpawnSidecar) {
    return null;
  }

  const isPersistentConnected =
    connection.status === 'connected' && connection.mode === 'persistent';
  const isEphemeralConnected =
    connection.status === 'connected' && connection.mode === 'ephemeral';

  const handleConnectPersistent = async () => {
    setLocalError(null);
    setLastFailedAction(null);
    try {
      const next = await connect({ mode: 'persistent', autoStart });
      if (next.status === 'connected' && !next.error) {
        const nodeId = useConnectionStore.getState().activeNodeId;
        if (nodeId) onConnected?.(nodeId);
      } else if (next.error || next.status === 'error') {
        setLastFailedAction('persistent');
        setLocalError(next.error || t('connection.localDaemon.connectPersistentFailed'));
      }
    } catch (err) {
      setLastFailedAction('persistent');
      setLocalError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleConnectEphemeral = async () => {
    setLocalError(null);
    setLastFailedAction(null);
    try {
      const next = await connect({ mode: 'ephemeral' });
      if (next.status === 'connected' && !next.error) {
        const nodeId = useConnectionStore.getState().activeNodeId;
        if (nodeId) onConnected?.(nodeId);
      } else if (next.error || next.status === 'error') {
        setLastFailedAction('ephemeral');
        setLocalError(next.error || t('connection.localDaemon.connectEphemeralFailed'));
      }
    } catch (err) {
      setLastFailedAction('ephemeral');
      setLocalError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleProbe = async () => {
    setLocalError(null);
    setLastFailedAction(null);
    try {
      await probeLocalDaemon();
    } catch (err) {
      setLastFailedAction('probe');
      setLocalError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRetryLastAction = () => {
    if (lastFailedAction === 'ephemeral') {
      void handleConnectEphemeral();
    } else if (lastFailedAction === 'probe') {
      void handleProbe();
    } else {
      void handleConnectPersistent();
    }
  };

  const diagnostic = connectionDiagnostic(localError);
  const handleCopyError = () => {
    if (!localError || typeof navigator === 'undefined' || !navigator.clipboard) {
      setCopyState('failed');
      return;
    }
    void navigator.clipboard
      .writeText(diagnostic)
      .then(() => {
        setCopyState('copied');
        window.setTimeout(() => setCopyState('idle'), 1800);
      })
      .catch(() => {
        setCopyState('failed');
      });
  };

  const localHostName =
    probeResult?.handshake?.hostname || connection.handshake?.hostname || '';

  const effectiveBootstrap: DaemonBootstrapState | null = React.useMemo(() => {
    if (
      bootstrapState &&
      (bootstrapState.status === 'checking' ||
        bootstrapState.status === 'downloading' ||
        bootstrapState.status === 'verifying' ||
        bootstrapState.status === 'error' ||
        bootstrapState.status === 'missing')
    ) {
      return bootstrapState;
    }
    if (
      updater &&
      probeResult &&
      !probeResult.alive &&
      !probeResult.daemonBinaryPath &&
      bootstrapState?.status !== 'ready'
    ) {
      return {
        status: 'missing',
        progressPercent: 0,
        targetVersion: '',
        binaryPath: '',
        error: '',
      };
    }
    return null;
  }, [bootstrapState, probeResult, updater]);

  const isBootstrapPreparing =
    bootstrapState?.status === 'checking' ||
    bootstrapState?.status === 'downloading' ||
    bootstrapState?.status === 'verifying';

  const handleBootstrapDownload = () => {
    if (!updater) return;
    setSelectBinaryError(null);
    setLocalError(null);
    const shouldForce = Boolean(probeResult?.daemonBinaryPath);
    void updater
      .bootstrapLocalDaemon(shouldForce ? { force: true } : undefined)
      .then((res) => {
        setBootstrapState(res);
        if (res.status === 'ready') {
          void probeLocalDaemon().catch(() => {});
        }
      })
      .catch(() => {});
  };

  const handleReinstallBootstrap = () => {
    if (!updater) return;
    const actionToRetry = lastFailedAction;
    setSelectBinaryError(null);
    setLocalError(null);
    void updater
      .bootstrapLocalDaemon({ force: true })
      .then(async (res) => {
        setBootstrapState(res);
        if (res.status !== 'ready') {
          return;
        }
        await probeLocalDaemon().catch(() => {});
        if (actionToRetry === 'ephemeral') {
          await handleConnectEphemeral();
        } else if (actionToRetry === 'persistent') {
          await handleConnectPersistent();
        }
      })
      .catch((err) => {
        setLocalError(err instanceof Error ? err.message : String(err));
      });
  };

  const handleSelectLocalBinary = () => {
    if (!updater) return;
    setSelectBinaryError(null);
    setLocalError(null);
    void updater
      .selectLocalDaemonBinary()
      .then((res) => {
        if (res.selected) {
          void probeLocalDaemon().catch(() => {});
        } else if (res.error) {
          setSelectBinaryError(res.error);
        }
      })
      .catch((err) => {
        setSelectBinaryError(err instanceof Error ? err.message : String(err));
      });
  };

  return (
    <div data-slot="local-daemon-card" className={cn('space-y-2.5', className)}>
      {effectiveBootstrap && updater ? (
        <DaemonBootstrapBanner
          bootstrap={effectiveBootstrap}
          selectError={selectBinaryError}
          onRetryDownload={handleBootstrapDownload}
          onSelectLocalBinary={handleSelectLocalBinary}
        />
      ) : null}
      {capabilities.canProbeLocalDaemon ? (
        <div
          data-slot="local-daemon-persistent-card"
          className={cn(
            'rounded-lg border bg-card p-4 tx-fast',
            isPersistentConnected ? 'border-emphasis/45' : 'border-border',
          )}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-2">
                <StatusIndicator
                  status={
                    isPersistentConnected
                      ? 'connected'
                      : probeResult?.alive
                        ? 'connected'
                        : 'idle'
                  }
                />
                <span className="truncate text-[14px] font-medium text-foreground">
                  {localHostName
                    ? t('connection.localDaemon.titleWithHost', { host: localHostName })
                    : t('connection.localDaemon.title')}
                </span>
              </div>
              <div className="text-[12.5px] text-muted-foreground">
                {t('connection.localDaemon.persistentDesc')}
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted-foreground">
                <span>
                  {probeResult?.alive
                    ? t('connection.localDaemon.probeAlive')
                    : probingLocal
                      ? t('connection.localDaemon.probing')
                      : t('connection.localDaemon.probeNotFound')}
                </span>
                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <span className="relative inline-flex shrink-0 items-center justify-center">
                    <input
                      type="checkbox"
                      checked={autoStart}
                      onChange={(e) => setAutoStart(e.target.checked)}
                      className="peer sr-only"
                    />
                    <span
                      aria-hidden="true"
                      className="inline-flex size-3.5 items-center justify-center rounded-sm border border-input bg-background text-transparent tx-fast peer-checked:border-primary peer-checked:bg-primary peer-checked:text-primary-foreground peer-hover:border-primary/60 peer-focus-visible:ring-2 peer-focus-visible:ring-ring/50"
                    >
                      <Check className="size-2.5" strokeWidth={2.75} />
                    </span>
                  </span>
                  <span>{t('connection.localDaemon.autoStartLabel')}</span>
                </label>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <AsyncActionButton
                variant="ghost"
                size="icon-sm"
                loading={probingLocal}
                onClick={handleProbe}
                aria-label={t('connection.localDaemon.reprobeAria')}
                title={t('connection.localDaemon.reprobeAria')}
              >
                <RefreshCw className="size-3.5" strokeWidth={1.75} />
              </AsyncActionButton>

              {isPersistentConnected && activeNodeId ? (
                <AsyncActionButton
                  variant="secondary"
                  size="sm"
                  data-slot="connect-local-persistent-btn"
                  onClick={() => onConnected?.(activeNodeId)}
                >
                  {t('connection.localDaemon.currentlyConnected')}
                </AsyncActionButton>
              ) : (
                <AsyncActionButton
                  variant="default"
                  size="sm"
                  data-slot="connect-local-persistent-btn"
                  loadingText={t('connection.localDaemon.connecting')}
                  onClick={handleConnectPersistent}
                >
                  <TerminalSquare className="size-3.5" strokeWidth={1.75} />
                  {t('connection.localDaemon.connectLocal')}
                </AsyncActionButton>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {capabilities.canSpawnSidecar ? (
        <div
          data-slot="local-daemon-ephemeral-card"
          className={cn(
            'rounded-lg border bg-card p-4 tx-fast',
            isEphemeralConnected ? 'border-amber/50' : 'border-border',
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-2">
                <StatusIndicator status={isEphemeralConnected ? 'connected' : 'idle'} />
                <span className="text-[14px] font-medium text-foreground">
                  {t('connection.localDaemon.ephemeralTitle')}
                </span>
              </div>
              <div className="text-[12.5px] text-muted-foreground">
                {t('connection.localDaemon.ephemeralDesc')}
              </div>
            </div>

            {isEphemeralConnected && activeNodeId ? (
              <AsyncActionButton
                variant="secondary"
                size="sm"
                data-slot="connect-local-ephemeral-btn"
                onClick={() => onConnected?.(activeNodeId)}
              >
                {t('connection.localDaemon.currentlyConnected')}
              </AsyncActionButton>
            ) : (
              <AsyncActionButton
                variant="outline"
                size="sm"
                data-slot="connect-local-ephemeral-btn"
                loadingText={t('connection.localDaemon.starting')}
                onClick={handleConnectEphemeral}
              >
                <Zap className="size-3.5" strokeWidth={1.75} />
                {t('connection.localDaemon.startEphemeral')}
              </AsyncActionButton>
            )}
          </div>
        </div>
      ) : null}

      {/* 三段式连接失败反馈：人话结果 + 恢复动作 + 默认折叠详情 */}
      {localError ? (
        <div
          role="alert"
          data-slot="local-daemon-error"
          className="space-y-2.5 rounded-lg border border-destructive/30 bg-destructive/8 px-3.5 py-3 text-[12.5px] text-foreground"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-destructive">
              {t('connection.localDaemon.errorTitle')}
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isBootstrapPreparing}
                onClick={handleRetryLastAction}
                className="h-7 px-2.5 text-[12px]"
              >
                {lastFailedAction === 'probe'
                  ? t('connection.localDaemon.retryProbe')
                  : t('connection.localDaemon.retryConnect')}
              </Button>
              {updater ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  data-slot="local-daemon-reinstall-btn"
                  disabled={isBootstrapPreparing}
                  onClick={handleReinstallBootstrap}
                  className="h-7 px-2.5 text-[12px]"
                >
                  {isBootstrapPreparing
                    ? t('connection.localDaemon.downloadingService')
                    : t('connection.localDaemon.redownloadService')}
                </Button>
              ) : null}
              {lastFailedAction !== 'ephemeral' && capabilities.canSpawnSidecar ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={isBootstrapPreparing}
                  onClick={() => void handleConnectEphemeral()}
                  className="h-7 px-2.5 text-[12px]"
                >
                  {t('connection.localDaemon.startEphemeral')}
                </Button>
              ) : null}
            </div>
          </div>
          <details className="text-[12px] text-muted-foreground">
            <summary className="cursor-pointer select-none hover:text-foreground">
              {t('connection.localDaemon.viewDetails')}
            </summary>
            <div className="mt-2 space-y-2 rounded-lg border border-border bg-background/80 p-2.5">
              <pre className="max-h-28 select-all overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] text-muted-foreground">
                {diagnostic}
              </pre>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyError}
                  className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-[11px] text-foreground tx-fast cursor-pointer hover:bg-accent"
                >
                  {copyState === 'copied' ? (
                    <>
                      <Check className="size-3 text-emphasis" strokeWidth={1.75} />
                      <span>{t('connection.localDaemon.copiedDiagnostics')}</span>
                    </>
                  ) : (
                    <>
                      <Copy className="size-3" strokeWidth={1.75} />
                      <span>{t('connection.localDaemon.copyDiagnostics')}</span>
                    </>
                  )}
                </button>
                {copyState === 'failed' ? (
                  <span className="text-[11px] text-muted-foreground">
                    {t('connection.localDaemon.manualCopyHint')}
                  </span>
                ) : null}
              </div>
            </div>
          </details>
        </div>
      ) : null}
    </div>
  );
};
LocalDaemonCard.displayName = 'LocalDaemonCard';
