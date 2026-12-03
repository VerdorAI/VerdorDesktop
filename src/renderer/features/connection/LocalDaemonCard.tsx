import * as React from 'react';
import { RefreshCw, TerminalSquare, Zap } from 'lucide-react';
import { AsyncActionButton, StatusIndicator } from '@/components/common';
import { cn } from '@/lib/utils';
import type { PlatformCapabilities } from '@/platform/capabilities';
import { useConnectionStore } from '@/stores/connection.store';

// ==============================
// 导出属性契约与本机守护卡片组件
// ==============================

/**
 * {@link LocalDaemonCard} 组件的输入属性。
 */
export interface LocalDaemonCardProps {
  /** 当前宿主运行态平台能力矩阵，用于门控本机 UDS 探测与临时边车拉起卡片可见性。 */
  capabilities: PlatformCapabilities;
  /** 本机常驻或临时边车节点连接并握手成功后的回调，参数为活跃节点 ID。 */
  onConnected?: (nodeId: string) => void;
  /** 附加到卡片组外层容器的样式类名。 */
  className?: string;
}

/**
 * `[Renderer]` 本机常驻守护探测（UDS）与 `--ephemeral` 临时试用边车卡片。
 *
 * @remarks
 * 受 `capabilities` 严格门控：
 * - 当 `canProbeLocalDaemon` 与 `canSpawnSidecar` 均为 `false`（如纯静态 Web 环境）时直接返回 `null`；
 * - 若支持 `canProbeLocalDaemon` 且尚无探活结果，组件挂载后会自动发起一次静默 UDS 探测；
 * - 「临时试用边车」会通过主进程以 `verdor daemon --ephemeral` 启动随用随清的独立进程，
 *   退出时自动回收且不会抢占本机常驻 Daemon 单实例锁。
 */
export const LocalDaemonCard: React.FC<LocalDaemonCardProps> = ({
  capabilities,
  onConnected,
  className,
}) => {
  const connection = useConnectionStore((s) => s.connection);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const probeResult = useConnectionStore((s) => s.probeResult);
  const probingLocal = useConnectionStore((s) => s.probingLocal);
  const probeLocalDaemon = useConnectionStore((s) => s.probeLocalDaemon);
  const connect = useConnectionStore((s) => s.connect);

  const [autoStart, setAutoStart] = React.useState(true);
  const [localError, setLocalError] = React.useState<string | null>(null);
  const autoProbedRef = React.useRef(false);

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
    try {
      const next = await connect({ mode: 'persistent', autoStart });
      if (next.status === 'connected') {
        const nodeId = useConnectionStore.getState().activeNodeId;
        if (nodeId) onConnected?.(nodeId);
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleConnectEphemeral = async () => {
    setLocalError(null);
    try {
      const next = await connect({ mode: 'ephemeral' });
      if (next.status === 'connected') {
        const nodeId = useConnectionStore.getState().activeNodeId;
        if (nodeId) onConnected?.(nodeId);
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleProbe = async () => {
    setLocalError(null);
    try {
      await probeLocalDaemon();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    }
  };

  const persistentTitle =
    probeResult?.handshake?.hostname ||
    connection.handshake?.hostname ||
    '本机常驻 Daemon';

  const socketDisplay =
    probeResult?.endpoint?.address ||
    (isPersistentConnected ? connection.endpointAddress : '') ||
    probeResult?.endpointFile ||
    '~/.verdor/daemon/d-*.sock';

  return (
    <div className={cn('space-y-2.5', className)}>
      {capabilities.canProbeLocalDaemon ? (
        <div
          className={cn(
            'rounded-xl border bg-card p-4 tx-fast',
            isPersistentConnected ? 'border-primary/45' : 'border-border',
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
                  {persistentTitle}（本机常驻）
                </span>
              </div>
              <div className="truncate font-mono text-[12px] text-muted-foreground">
                local_uds · {socketDisplay}
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted-foreground">
                <span>
                  {probeResult?.alive
                    ? `已就绪 · PID ${probeResult.endpoint?.pid ?? '—'}`
                    : probingLocal
                      ? '正在探测本机 UDS 守护进程…'
                      : '未探测到运行中的常驻进程'}
                </span>
                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoStart}
                    onChange={(e) => setAutoStart(e.target.checked)}
                    className="size-3.5 rounded border-input accent-[var(--primary)]"
                  />
                  <span>未启动时自动拉起守护进程</span>
                </label>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <AsyncActionButton
                variant="ghost"
                size="icon-sm"
                loading={probingLocal}
                onClick={handleProbe}
                aria-label="重新探测本机守护进程"
                title="重新探测本机 UDS"
              >
                <RefreshCw className="size-3.5" strokeWidth={1.75} />
              </AsyncActionButton>

              {isPersistentConnected && activeNodeId ? (
                <AsyncActionButton
                  variant="secondary"
                  size="sm"
                  onClick={() => onConnected?.(activeNodeId)}
                >
                  当前已连
                </AsyncActionButton>
              ) : (
                <AsyncActionButton
                  variant="default"
                  size="sm"
                  loadingText="连接中…"
                  onClick={handleConnectPersistent}
                >
                  <TerminalSquare className="size-3.5" strokeWidth={1.75} />
                  {probeResult?.alive ? '连接本机' : '拉起并连接'}
                </AsyncActionButton>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {capabilities.canSpawnSidecar ? (
        <div
          className={cn(
            'rounded-xl border bg-card p-4 tx-fast',
            isEphemeralConnected ? 'border-amber/50' : 'border-border',
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-2">
                <StatusIndicator status="warning" />
                <span className="text-[14px] font-medium text-foreground">
                  临时试用边车（Ephemeral）
                </span>
              </div>
              <div className="font-mono text-[12px] text-muted-foreground">
                verdor daemon --ephemeral · 退出即回收，不抢占常驻锁
              </div>
            </div>

            {isEphemeralConnected && activeNodeId ? (
              <AsyncActionButton
                variant="secondary"
                size="sm"
                onClick={() => onConnected?.(activeNodeId)}
              >
                当前已连
              </AsyncActionButton>
            ) : (
              <AsyncActionButton
                variant="outline"
                size="sm"
                loadingText="拉起中…"
                onClick={handleConnectEphemeral}
              >
                <Zap className="size-3.5" strokeWidth={1.75} />
                拉起并连接
              </AsyncActionButton>
            )}
          </div>
        </div>
      ) : null}

      {localError ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12.5px] text-destructive">
          {localError}
        </div>
      ) : null}
    </div>
  );
};
LocalDaemonCard.displayName = 'LocalDaemonCard';
