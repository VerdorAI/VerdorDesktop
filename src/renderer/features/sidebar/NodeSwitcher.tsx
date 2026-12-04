import * as React from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Check, ChevronsUpDown, Laptop, Server, Settings2, Sparkles } from 'lucide-react';
import { StatusIndicator, type StatusKind } from '@/components/common';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出组件 Props 接口
// ==============================

/**
 * {@link NodeSwitcher} 组件属性。
 */
export interface NodeSwitcherProps {
  /** 点击「管理节点与连接…」时的自定义跳转回调；未传入时默认导航至 `/connect` 路由。 */
  onOpenNodes?: () => void;

  /**
   * 节点切换弹出菜单开启或关闭时的通知回调，用于在悬浮预览态锁定
   * {@link ./SidebarHoverPeek#SidebarHoverPeek | SidebarHoverPeek} 防止指针移入弹出菜单时侧栏折叠。
   */
  onOpenChange?: (open: boolean) => void;

  /** 可选附加触发器按钮类名。 */
  className?: string;
}

// ==============================
// 私有状态映射与文案辅助函数
// ==============================

// 将连接存储层的连接状态与临时边车标志映射为通用状态点类型
function mapConnectionStatusToIndicator(
  status: 'disconnected' | 'connecting' | 'connected' | 'error',
  ephemeral?: boolean,
): StatusKind {
  if (status === 'connected') return ephemeral ? 'warning' : 'connected';
  if (status === 'connecting') return 'connecting';
  if (status === 'error') return 'error';
  return 'idle';
}

// 根据连接状态与节点数量生成底栏简洁副文案（单本机正常连接时不显示冗余副文案）
function resolveNodeSubtitle(
  status: string,
  showConnectedLabel: boolean,
): string {
  if (status === 'connecting') return '连接中…';
  if (status === 'error' || status === 'disconnected') return '连接断开';
  if (status === 'connected') {
    return showConnectedLabel ? '已连接' : '';
  }
  return '';
}

// 将远端配置传输类型转为面向用户的自然中文标签
function formatProfileTransportLabel(transport: string): string {
  switch (transport) {
    case 'ssh_tunnel':
      return 'SSH 连接';
    case 'hub_zk_relay':
      return '中继加密连接';
    case 'connect_https':
    case 'direct_tls':
      return 'HTTPS 直连';
    default:
      return '远端设备';
  }
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 锚定在侧边栏底部的紧凑型活跃 Daemon 节点指示器与快捷切换弹出面板。
 *
 * @remarks
 * 依赖 TanStack Router（`useNavigate`）及 `connectionStore` / `uiStore`：
 * - **运行态能力裁剪**：依据 `getPlatformCapabilities` 在纯 Web 降级模式下自动隐藏本机 UDS 常驻探活与临时边车启动入口，
 *   并按 `supportedTransports` 过滤远端配置文件列表；
 * - **安全跳转策略**：`ssh_tunnel` 远端配置支持原地发起连接，而直连 TCP / HTTPS / Hub 中继由于需要交互式会话凭据，会引导跳转至 `/connect`；
 * - **浮层锁与卸载清理**：Popover 开关状态通过 `onOpenChange` 同步外传，并在组件卸载时兜底上报 `false`。
 *
 * @param props - 组件属性 {@link NodeSwitcherProps}
 * @returns 节点切换弹出菜单节点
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

  const pushToast = useUiStore((s) => s.pushToast);

  const capabilities = getPlatformCapabilities();

  const activeNode = React.useMemo(
    () => nodes.find((n) => n.nodeId === activeNodeId) ?? null,
    [nodes, activeNodeId],
  );

  const visibleProfiles = React.useMemo(
    () => profiles.filter((p) => capabilities.supportedTransports.includes(p.transport)),
    [capabilities.supportedTransports, profiles],
  );

  const displayName =
    activeNode?.label ||
    connection.handshake?.hostname ||
    (connection.status === 'connected' ? '本机' : '未连接设备');

  const showConnectedSubtitle =
    connection.mode === 'remote' || nodes.length > 1 || visibleProfiles.length > 0;

  const subtitle = resolveNodeSubtitle(connection.status, showConnectedSubtitle);

  const indicatorStatus = mapConnectionStatusToIndicator(
    connection.status,
    connection.handshake?.ephemeral,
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
      } else if (next.status === 'error') {
        pushToast('无法连接本机后台服务，请通过设备管理查看详情并重试', 'error');
      }
    } catch {
      pushToast('无法连接本机后台服务，请通过设备管理查看详情并重试', 'error');
    }
  };

  const handleConnectLocalEphemeral = async () => {
    handleOpenChange(false);
    try {
      const next = await connect({ mode: 'ephemeral' });
      const nodeId = useConnectionStore.getState().activeNodeId;
      if (next.status === 'connected' && nodeId) {
        void navigate({ to: '/nodes/$nodeId', params: { nodeId } });
      } else if (next.status === 'error') {
        pushToast('无法启动本机随应用服务，请通过设备管理查看详情并重试', 'error');
      }
    } catch {
      pushToast('无法启动本机随应用服务，请通过设备管理查看详情并重试', 'error');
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
        } else if (next.status === 'error') {
          pushToast(`无法连接设备「${profile.name}」，请前往设备管理检查配置`, 'error');
        }
      } catch {
        pushToast(`无法连接设备「${profile.name}」，请前往设备管理检查配置`, 'error');
      }
      return;
    }

    // 直连 TCP / Connect HTTPS / Hub 端到端加密中继需在 /connect 页面补充或校验会话凭据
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
          data-slot="node-switcher-trigger"
          title={subtitle ? `${displayName} · ${subtitle}` : displayName}
          aria-label={`当前设备：${displayName}`}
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
            {subtitle ? (
              <div className="mt-0.5 truncate text-[10.5px] leading-tight text-muted-foreground">
                {subtitle}
              </div>
            ) : null}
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
        className="popover-glass w-64 p-1.5 text-[12.5px]"
      >
        <div className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
          切换运行设备
        </div>

        <div className="space-y-0.5">
          {capabilities.canProbeLocalDaemon ? (
            <button
              type="button"
              data-slot="node-switcher-local-persistent"
              onClick={() => void handleConnectLocalPersistent()}
              className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left tx-fast cursor-pointer hover:bg-accent"
            >
              <span className="flex min-w-0 items-center gap-2">
                <Laptop className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
                <span className="min-w-0">
                  <span className="block truncate font-medium text-foreground">本机后台运行</span>
                  <span className="block truncate text-[11px] text-muted-foreground">
                    关闭窗口后保持后台运行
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
              data-slot="node-switcher-local-ephemeral"
              onClick={() => void handleConnectLocalEphemeral()}
              className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left tx-fast cursor-pointer hover:bg-accent"
            >
              <span className="flex min-w-0 items-center gap-2">
                <Sparkles className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
                <span className="min-w-0">
                  <span className="block truncate font-medium text-foreground">本机随应用运行</span>
                  <span className="block truncate text-[11px] text-muted-foreground">
                    随应用启动与退出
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
                    <span className="block truncate text-[11px] text-muted-foreground">
                      {node.transportLabel || '已连接'}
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
                    <span className="block truncate text-[11px] text-muted-foreground">
                      {profile.address || profile.sshTarget || formatProfileTransportLabel(profile.transport)}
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
          <span>管理设备与连接…</span>
        </button>
      </PopoverContent>
    </Popover>
  );
};
NodeSwitcher.displayName = 'NodeSwitcher';
