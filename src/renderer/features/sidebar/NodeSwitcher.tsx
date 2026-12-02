import * as React from 'react';
import { useNavigate } from '@tanstack/react-router';
import { StatusIndicator, type StatusKind } from '@/components/common';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';

export interface NodeSwitcherProps {
  /** Optional handler invoked when clicking the active node card; defaults to navigating to `/connect`. */
  onOpenNodes?: () => void;
  className?: string;
}

function mapConnectionStatusToIndicator(
  status: 'disconnected' | 'connecting' | 'connected' | 'error',
  ephemeral?: boolean,
): StatusKind {
  if (status === 'connected') return ephemeral ? 'warning' : 'connected';
  if (status === 'connecting') return 'connecting';
  if (status === 'error') return 'error';
  return 'idle';
}

function resolveTransportSubtitle(
  mode: string | null,
  transportLabel: string,
  status: string,
): string {
  if (status !== 'connected') {
    if (status === 'connecting') return '正在握手连接…';
    if (status === 'error') return '连接异常 · 点击排查';
    return '未连接 · 点击接入节点';
  }
  if (transportLabel) return transportLabel;
  if (mode === 'ephemeral') return 'Ephemeral · 独立 Socket';
  if (mode === 'persistent') return '本机常驻 · UDS';
  if (mode === 'remote') return '远端节点';
  return '已连接';
}

/**
 * Compact active-node indicator & switcher anchored in the sidebar footer.
 * Aligned with `0006-desktop-workbench-v1.html` L378-385.
 */
export const NodeSwitcher: React.FC<NodeSwitcherProps> = ({ onOpenNodes, className }) => {
  const navigate = useNavigate();
  const connection = useConnectionStore((s) => s.connection);
  const nodes = useConnectionStore((s) => s.nodes);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);

  const activeNode = React.useMemo(
    () => nodes.find((n) => n.nodeId === activeNodeId) ?? null,
    [nodes, activeNodeId],
  );

  const displayName =
    activeNode?.label ||
    connection.handshake?.hostname ||
    (connection.status === 'connected' ? '当前节点' : '未连接节点');

  const subtitle = resolveTransportSubtitle(
    connection.mode,
    activeNode?.transportLabel || connection.transportLabel,
    connection.status,
  );

  const indicatorStatus = mapConnectionStatusToIndicator(
    connection.status,
    connection.handshake?.ephemeral,
  );

  const handleClick = () => {
    if (onOpenNodes) {
      onOpenNodes();
      return;
    }
    void navigate({ to: '/connect' });
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      title={`${displayName} (${subtitle})`}
      className={cn(
        'flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1 text-left tx-fast cursor-pointer hover:bg-sidebar-accent',
        className,
      )}
    >
      <StatusIndicator status={indicatorStatus} size="sm" className="shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-medium leading-tight text-foreground">
          {displayName}
        </div>
        <div className="mt-0.5 truncate font-mono text-[11px] leading-tight text-muted-foreground">
          {subtitle}
        </div>
      </div>
    </button>
  );
};
NodeSwitcher.displayName = 'NodeSwitcher';
