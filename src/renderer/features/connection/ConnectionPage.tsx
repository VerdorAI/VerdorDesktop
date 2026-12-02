import * as React from 'react';
import { useNavigate } from '@tanstack/react-router';
import { ArrowLeft, Info, Unplug } from 'lucide-react';
import { AsyncActionButton, StatusIndicator } from '@/components/common';
import { ZephyrBrandIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { HubAccountCard } from './HubAccountCard';
import { LocalDaemonCard } from './LocalDaemonCard';
import { RemoteNodeCard } from './RemoteNodeCard';

export interface ConnectionPageProps {
  /** Optional callback after a node connects successfully; defaults to navigating to `/nodes/$nodeId`. */
  onConnected?: (nodeId: string) => void;
  /** Optional className for container styling. */
  className?: string;
}

/**
 * `/connect` connection wizard & 「节点与连接」 view.
 * Strictly aligned with `0006-desktop-workbench-v1.html` L762-796 & `design/0006 §3.6`.
 */
export const ConnectionPage: React.FC<ConnectionPageProps> = ({ onConnected, className }) => {
  const navigate = useNavigate();
  const connection = useConnectionStore((s) => s.connection);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const disconnect = useConnectionStore((s) => s.disconnect);
  const loadProfiles = useConnectionStore((s) => s.loadProfiles);
  const simulatedRuntime = useUiStore((s) => s.simulatedRuntime);

  const capabilities = React.useMemo(
    () => getPlatformCapabilities(simulatedRuntime ?? undefined),
    [simulatedRuntime],
  );

  React.useEffect(() => {
    void loadProfiles().catch(() => {});
  }, [loadProfiles]);

  const handleConnected = React.useCallback(
    (nodeId: string) => {
      if (onConnected) {
        onConnected(nodeId);
        return;
      }
      void navigate({
        to: '/nodes/$nodeId',
        params: { nodeId },
      });
    },
    [navigate, onConnected],
  );

  const handleReturnToWorkbench = () => {
    if (!activeNodeId) return;
    void navigate({
      to: '/nodes/$nodeId',
      params: { nodeId: activeNodeId },
    });
  };

  const isConnected = connection.status === 'connected' && Boolean(activeNodeId);
  const isWebRuntime = capabilities.runtime === 'web';

  return (
    <div
      data-slot="connection-page"
      className={cn(
        'contain-panel flex h-full w-full flex-col overflow-y-auto bg-background text-foreground',
        className,
      )}
    >
      <div className="mx-auto w-full max-w-[720px] space-y-6 px-6 py-8 sm:px-8">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <ZephyrBrandIcon size={24} />
              <h1 className="text-[20px] font-medium tracking-[-0.015em] text-foreground">
                节点与接入方式
              </h1>
            </div>
            <p className="text-[13.5px] text-muted-foreground">
              同一套工作台框架支持本机守护、临时边车与远端零知识中继节点。
            </p>
          </div>

          {isConnected ? (
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={handleReturnToWorkbench}>
                <ArrowLeft className="size-3.5" strokeWidth={1.75} />
                返回工作台
              </Button>
              <AsyncActionButton
                variant="ghost"
                size="sm"
                loadingText="断开中…"
                onClick={async () => {
                  await disconnect();
                }}
              >
                <Unplug className="size-3.5" strokeWidth={1.75} />
                断开
              </AsyncActionButton>
            </div>
          ) : null}
        </div>

        {/* Active connection summary banner if already connected */}
        {isConnected ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/35 bg-card px-4 py-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <StatusIndicator status="connected" />
              <div className="min-w-0">
                <div className="truncate text-[13.5px] font-medium text-foreground">
                  已连接：{connection.handshake?.hostname || activeNodeId}
                </div>
                <div className="truncate font-mono text-[12px] text-muted-foreground">
                  {connection.transportLabel || connection.mode} · {connection.endpointAddress}
                </div>
              </div>
            </div>
            <Button variant="secondary" size="sm" onClick={handleReturnToWorkbench}>
              进入会话画布
            </Button>
          </div>
        ) : null}

        {/* Honest pure-static Web runtime capability degradation banner */}
        {isWebRuntime ? (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-xl border border-border bg-muted/60 px-4 py-3 text-[13px] leading-relaxed text-muted-foreground"
          >
            <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
            <span>
              当前处于纯静态 Web 运行态，已按{' '}
              <span className="font-mono text-foreground">PlatformCapabilities</span> 自动隐藏本机
              UDS 与 <span className="font-mono text-foreground">--ephemeral</span> 边车节点。
            </span>
          </div>
        ) : null}

        {/* Connection error banner */}
        {connection.status === 'error' && connection.error ? (
          <div className="rounded-xl border border-destructive/35 bg-destructive/8 px-4 py-3 text-[13px] text-destructive">
            连接失败：{connection.error}
          </div>
        ) : null}

        {/* Node cards */}
        <div className="space-y-3">
          <LocalDaemonCard capabilities={capabilities} onConnected={handleConnected} />
          <HubAccountCard onConnected={handleConnected} />
          <RemoteNodeCard capabilities={capabilities} onConnected={handleConnected} />
        </div>
      </div>
    </div>
  );
};
ConnectionPage.displayName = 'ConnectionPage';
