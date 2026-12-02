import * as React from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Check, ChevronsUpDown, Laptop, Server, Settings2, Sparkles } from 'lucide-react';
import { StatusIndicator, type StatusKind } from '@/components/common';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';

export interface NodeSwitcherProps {
  /** Optional handler invoked when opening the node management view; defaults to navigating to `/connect`. */
  onOpenNodes?: () => void;
  /** Notifies parent when the node switcher Popover opens/closes (used to lock Hover Peek). */
  onOpenChange?: (open: boolean) => void;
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
 * Compact active-node indicator & popover switcher anchored in the sidebar footer.
 * Respects `PlatformCapabilities` (hides local UDS & ephemeral sidecar in pure Web mode)
 * and notifies parent on popover open/close to prevent Hover Peek premature collapse.
 */
export const NodeSwitcher: React.FC<NodeSwitcherProps> = ({
  onOpenNodes,
  onOpenChange,
  className,
}) => {
  const navigate = useNavigate();
  const [open, setOpen] = React.useState(false);

  const connection = useConnectionStore((s) => s.connection);
  const nodes = useConnectionStore((s) => s.nodes);
  const profiles = useConnectionStore((s) => s.profiles);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const connect = useConnectionStore((s) => s.connect);
  const setActiveNode = useConnectionStore((s) => s.setActiveNode);

  const simulatedRuntime = useUiStore((s) => s.simulatedRuntime);
  const pushToast = useUiStore((s) => s.pushToast);

  const capabilities = React.useMemo(
    () => getPlatformCapabilities(simulatedRuntime ?? undefined),
    [simulatedRuntime],
  );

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

  const visibleProfiles = React.useMemo(
    () => profiles.filter((p) => capabilities.supportedTransports.includes(p.transport)),
    [capabilities.supportedTransports, profiles],
  );

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      setOpen(nextOpen);
      onOpenChange?.(nextOpen);
    },
    [onOpenChange],
  );

  React.useEffect(() => {
    return () => {
      onOpenChange?.(false);
    };
  }, [onOpenChange]);

  const handleManageNodes = () => {
    handleOpenChange(false);
    if (onOpenNodes) {
      onOpenNodes();
      return;
    }
    void navigate({ to: '/connect' });
  };

  const handleConnectLocalPersistent = async () => {
    handleOpenChange(false);
    try {
      const next = await connect({ mode: 'persistent' });
      const nodeId = useConnectionStore.getState().activeNodeId;
      if (next.status === 'connected' && nodeId) {
        void navigate({ to: '/nodes/$nodeId', params: { nodeId } });
      }
    } catch (err) {
      pushToast(`连接本机常驻 Daemon 失败：${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  };

  const handleConnectLocalEphemeral = async () => {
    handleOpenChange(false);
    try {
      const next = await connect({ mode: 'ephemeral' });
      const nodeId = useConnectionStore.getState().activeNodeId;
      if (next.status === 'connected' && nodeId) {
        void navigate({ to: '/nodes/$nodeId', params: { nodeId } });
      }
    } catch (err) {
      pushToast(`启动临时隔离边车失败：${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  };

  const handleSelectProfile = async (profileId: string) => {
    const profile = visibleProfiles.find((item) => item.id === profileId);
    if (!profile) return;
    handleOpenChange(false);

    if (profile.transport === 'ssh_tunnel' && profile.sshTarget && profile.remoteSocketPath) {
      try {
        const next = await connect({
          mode: 'remote',
          profileId: profile.id,
          profileName: profile.name,
          remote: {
            transport: 'ssh_tunnel',
            sshTarget: profile.sshTarget,
            remoteSocketPath: profile.remoteSocketPath,
            ...(profile.sshPort ? { sshPort: profile.sshPort } : {}),
            ...(profile.identityFile ? { identityFile: profile.identityFile } : {}),
          },
        });
        const nodeId = useConnectionStore.getState().activeNodeId;
        if (next.status === 'connected' && nodeId) {
          void navigate({ to: '/nodes/$nodeId', params: { nodeId } });
        }
      } catch (err) {
        pushToast(
          `切换至节点「${profile.name}」失败：${err instanceof Error ? err.message : String(err)}`,
          'error',
        );
      }
      return;
    }

    // Direct TCP / Connect HTTPS / Hub ZK Relay require session credentials on /connect
    handleManageNodes();
  };

  const handleSelectExistingNode = (nodeId: string) => {
    handleOpenChange(false);
    setActiveNode(nodeId);
    void navigate({ to: '/nodes/$nodeId', params: { nodeId } });
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          title={`${displayName} (${subtitle})`}
          aria-label={`当前节点：${displayName}`}
          className={cn(
            'flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1 text-left tx-fast cursor-pointer hover:bg-sidebar-accent',
            className,
          )}
        >
          <StatusIndicator status={indicatorStatus} size="sm" className="shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[12.5px] font-medium leading-tight text-foreground">
              {displayName}
            </div>
            <div className="mt-0.5 truncate font-mono text-[10.5px] leading-tight text-muted-foreground">
              {subtitle}
            </div>
          </div>
          <ChevronsUpDown
            className="size-3 shrink-0 text-muted-foreground"
            strokeWidth={1.75}
          />
        </button>
      </PopoverTrigger>

      <PopoverContent
        side="top"
        align="start"
        sideOffset={8}
        className="popover-glass z-[var(--z-popover)] w-64 p-1.5 text-[12.5px]"
      >
        <div className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
          已接入与可用 Daemon 节点
        </div>

        <div className="space-y-0.5">
          {capabilities.canProbeLocalDaemon ? (
            <button
              type="button"
              onClick={() => void handleConnectLocalPersistent()}
              className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left tx-fast cursor-pointer hover:bg-accent"
            >
              <span className="flex min-w-0 items-center gap-2">
                <Laptop className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
                <span className="min-w-0">
                  <span className="block truncate font-medium text-foreground">本机常驻 Daemon</span>
                  <span className="block truncate font-mono text-[10.5px] text-muted-foreground">
                    UDS 直连
                  </span>
                </span>
              </span>
              {connection.status === 'connected' && connection.mode === 'persistent' ? (
                <Check className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} />
              ) : null}
            </button>
          ) : null}

          {capabilities.canSpawnSidecar ? (
            <button
              type="button"
              onClick={() => void handleConnectLocalEphemeral()}
              className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left tx-fast cursor-pointer hover:bg-accent"
            >
              <span className="flex min-w-0 items-center gap-2">
                <Sparkles className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
                <span className="min-w-0">
                  <span className="block truncate font-medium text-foreground">临时隔离边车</span>
                  <span className="block truncate font-mono text-[10.5px] text-muted-foreground">
                    ephemeral · 退出即清理
                  </span>
                </span>
              </span>
              {connection.status === 'connected' && connection.mode === 'ephemeral' ? (
                <Check className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} />
              ) : null}
            </button>
          ) : null}

          {nodes
            .filter((node) => node.mode === 'remote' && node.status === 'connected')
            .map((node) => (
              <button
                key={node.nodeId}
                type="button"
                onClick={() => handleSelectExistingNode(node.nodeId)}
                className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left tx-fast cursor-pointer hover:bg-accent"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Server className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-foreground">{node.label}</span>
                    <span className="block truncate font-mono text-[10.5px] text-muted-foreground">
                      {node.transportLabel || node.endpointAddress}
                    </span>
                  </span>
                </span>
                {node.nodeId === activeNodeId ? (
                  <Check className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} />
                ) : null}
              </button>
            ))}

          {visibleProfiles.map((profile) => {
            const isActive =
              connection.status === 'connected' && activeNodeId === profile.id;
            return (
              <button
                key={profile.id}
                type="button"
                onClick={() => void handleSelectProfile(profile.id)}
                className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left tx-fast cursor-pointer hover:bg-accent"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Server className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-foreground">
                      {profile.name}
                    </span>
                    <span className="block truncate font-mono text-[10.5px] text-muted-foreground">
                      {profile.address || profile.sshTarget || profile.transport}
                    </span>
                  </span>
                </span>
                {isActive ? (
                  <Check className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} />
                ) : null}
              </button>
            );
          })}
        </div>

        <div className="my-1.5 h-px bg-border" />

        <button
          type="button"
          onClick={handleManageNodes}
          className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
        >
          <Settings2 className="size-3.5 shrink-0" strokeWidth={1.75} />
          <span>管理节点与连接…</span>
        </button>
      </PopoverContent>
    </Popover>
  );
};
NodeSwitcher.displayName = 'NodeSwitcher';
