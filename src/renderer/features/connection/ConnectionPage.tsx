import * as React from 'react';
import { useNavigate } from '@tanstack/react-router';
import { ArrowLeft, Info, Unplug } from 'lucide-react';
import { AsyncActionButton, StatusIndicator } from '@/components/common';
import { VerdorBrandIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { HubAccountCard } from './HubAccountCard';
import { LocalDaemonCard } from './LocalDaemonCard';
import { RemoteNodeCard } from './RemoteNodeCard';

// ==============================
// 导出属性契约与连接向导页组件
// ==============================

/**
 * {@link ConnectionPage} 组件的输入属性。
 */
export interface ConnectionPageProps {
  /** 任意连接卡片握手成功后的自定义回调；未传入时默认导航至 `/nodes/$nodeId`。 */
  onConnected?: (nodeId: string) => void;
  /** 附加到最外层页面滚动容器的样式类名。 */
  className?: string;
}

/**
 * `[Renderer]` `/connect` 节点连接向导与「节点与接入方式」管理视图。
 *
 * @remarks
 * 组合本机常驻/边车探测（{@link LocalDaemonCard}）、VerdorHub 零知识中继（{@link HubAccountCard}）
 * 与远端直连卡片（{@link RemoteNodeCard}），并遵循以下运行时与状态边界：
 * - 页面挂载后自动调用 `useConnectionStore.loadProfiles()` 恢复已保存的远端节点档案，加载异常时
 *   静默降级不阻断向导页展示；
 * - 依据 `getPlatformCapabilities` 与 `useUiStore.simulatedRuntime` 动态裁剪本机 capability：
 *   纯静态 Web 运行态自动隐藏本机 UDS 与 `--ephemeral` 边车卡片并展示诚实降级说明横幅；
 * - 必须在 TanStack Router 上下文（提供 `useNavigate`）中渲染。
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
        {/* 页眉与已连接快捷操作区 */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <VerdorBrandIcon size={24} />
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

        {/* 当前已连接节点摘要条 */}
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

        {/* 纯静态 Web 运行态诚实能力降级提示条 */}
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

        {/* 节点连接失败全局错误信息条 */}
        {connection.status === 'error' && connection.error ? (
          <div className="rounded-xl border border-destructive/35 bg-destructive/8 px-4 py-3 text-[13px] text-destructive">
            连接失败：{connection.error}
          </div>
        ) : null}

        {/* 三类节点接入卡片列表 */}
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
