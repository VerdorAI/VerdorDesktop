import * as React from 'react';
import { useNavigate } from '@tanstack/react-router';
import {
  Check,
  ChevronsUpDown,
  Laptop,
  Loader2,
  Radio,
  Server,
  Settings2,
  Sparkles,
} from 'lucide-react';
import type {
  HubNodeInfo,
  HubPubKeyMismatchDetail,
  HubSessionSummary,
} from '@shared/contracts/desktop-api';
import { StatusIndicator, type StatusKind } from '@/components/common';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { PubKeyMismatchDialog, formatHubErrorMessage } from '@/features/hub';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出组件 Props 接口
// ==============================

/**
 * {@link NodeSwitcher} 组件属性。
 */
export interface NodeSwitcherProps {
  /** 点击「管理设备与连接…」时的自定义跳转回调；未传入时默认导航至 `/connect` 路由。 */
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

// 将连接存储层的连接状态与临时边车/无感重连标志映射为通用状态点类型
function mapConnectionStatusToIndicator(
  status: 'disconnected' | 'connecting' | 'connected' | 'error',
  ephemeral?: boolean,
  reconnecting?: boolean,
): StatusKind {
  if (status === 'connected') {
    if (reconnecting) return 'connecting';
    return ephemeral ? 'warning' : 'connected';
  }
  if (status === 'connecting') return 'connecting';
  if (status === 'error') return 'error';
  return 'idle';
}

// 根据连接状态与节点数量生成底栏简洁副文案（单本机正常连接时不显示冗余副文案）
function resolveNodeSubtitle(
  status: string,
  reconnecting: boolean | undefined,
  showConnectedLabel: boolean,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  if (status === 'connecting') return t('sidebar.nodeSwitcher.connecting');
  if (status === 'connected' && reconnecting) return t('sidebar.nodeSwitcher.reconnecting');
  if (status === 'error' || status === 'disconnected') return t('sidebar.nodeSwitcher.disconnected');
  if (status === 'connected') {
    return showConnectedLabel ? t('sidebar.nodeSwitcher.connected') : '';
  }
  return '';
}

// 将远端配置传输类型转为面向用户的自然语言标签
function formatProfileTransportLabel(
  transport: string,
  t: (key: string) => string,
): string {
  switch (transport) {
    case 'ssh_tunnel':
      return t('connection.transport.ssh_tunnel');
    case 'hub_zk_relay':
      return t('connection.transport.hub_zk_relay');
    case 'connect_https':
    case 'direct_tls':
      return t('connection.transport.connect_https');
    default:
      return t('connection.transport.remoteFallback');
  }
}

// 提取 Hub 服务地址的域名与端口用于多 Hub 设备区隔显示
function formatHubHost(hubUrl: string): string {
  try {
    return new URL(hubUrl).host;
  } catch {
    return hubUrl;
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
 * - **运行态能力裁剪**：依据 `getPlatformCapabilities` 在纯 Web 降级模式下自动隐藏本机常驻探活与临时启动入口，
 *   并按 `supportedTransports` 过滤远端配置文件列表；
 * - **VerdorHub 已配对设备热切换**：已完成配对时自动展示名下其他在线设备，
 *   支持一键切换并受 {@link PubKeyMismatchDialog} 设备指纹防篡改保护，同时提供直达「设备与连接」的快捷入口；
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
  const { t } = useAppTranslation('nav');
  const navigate = useNavigate();
  const [open, setOpen] = React.useState(false);

  const connection = useConnectionStore((s) => s.connection);
  const nodes = useConnectionStore((s) => s.nodes);
  const profiles = useConnectionStore((s) => s.profiles);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const connect = useConnectionStore((s) => s.connect);
  const applyConnectionState = useConnectionStore((s) => s.applyConnectionState);
  const setActiveNode = useConnectionStore((s) => s.setActiveNode);

  const pushToast = useUiStore((s) => s.pushToast);

  const capabilities = getPlatformCapabilities();

  // VerdorHub 多服务在线设备与公钥变更高危阻断状态
  const [hubSessions, setHubSessions] = React.useState<HubSessionSummary[]>([]);
  const [hubNodes, setHubNodes] = React.useState<HubNodeInfo[]>([]);
  const [switchingHubKey, setSwitchingHubKey] = React.useState<string | null>(null);
  const [mismatchState, setMismatchState] = React.useState<{
    readonly mismatch: HubPubKeyMismatchDetail;
    readonly deviceName: string;
    readonly hubUrl?: string;
  } | null>(null);
  const [mismatchReconnecting, setMismatchReconnecting] = React.useState(false);
  const [mismatchError, setMismatchError] = React.useState<string | null>(null);
  const hubLoadGenRef = React.useRef(0);

  const refreshHubNodes = React.useCallback(() => {
    const hub = getVerdorClient().hub;
    if (!hub) {
      setHubSessions([]);
      setHubNodes([]);
      return;
    }
    const gen = ++hubLoadGenRef.current;
    const loadSessions = async (): Promise<HubSessionSummary[]> => {
      let list: HubSessionSummary[] = [];
      if (typeof hub.listSessions === 'function') {
        list = await hub.listSessions();
      }
      if (list.length === 0) {
        const single = await hub.getSession();
        if (Array.isArray(single.sessions) && single.sessions.length > 0) {
          list = [...single.sessions];
        } else if (single.status !== 'unauthenticated') {
          list = [single];
        }
      }
      return list;
    };

    void loadSessions()
      .then(async (sessions) => {
        if (hubLoadGenRef.current !== gen) return;
        setHubSessions(sessions);
        const paired = sessions.filter((item) => item.paired && !item.daemonOnly);
        if (paired.length === 0) {
          setHubNodes([]);
          return;
        }
        const results = await Promise.allSettled(
          paired.map(async (entry) => {
            const list = await hub.listMyNodes(entry.hubUrl);
            return list.map((node) => ({ ...node, hubUrl: node.hubUrl || entry.hubUrl }));
          }),
        );
        if (hubLoadGenRef.current !== gen) return;
        const merged: HubNodeInfo[] = [];
        for (const res of results) {
          if (res.status === 'fulfilled') {
            merged.push(...res.value);
          }
        }
        setHubNodes(merged);
      })
      .catch(() => {
        if (hubLoadGenRef.current !== gen) return;
        setHubSessions([]);
        setHubNodes([]);
      });
  }, []);

  React.useEffect(() => {
    refreshHubNodes();
    return () => {
      hubLoadGenRef.current += 1;
    };
  }, [refreshHubNodes]);

  React.useEffect(() => {
    if (open) {
      refreshHubNodes();
    }
  }, [open, refreshHubNodes]);

  const activeNode = React.useMemo(
    () => nodes.find((n) => n.nodeId === activeNodeId) ?? null,
    [nodes, activeNodeId],
  );

  const visibleProfiles = React.useMemo(
    () =>
      profiles.filter(
        (p) =>
          p.transport !== 'hub_zk_relay' && capabilities.supportedTransports.includes(p.transport),
      ),
    [capabilities.supportedTransports, profiles],
  );

  const onlineHubNodes = React.useMemo(
    () => hubNodes.filter((item) => item.online),
    [hubNodes],
  );

  const displayName =
    activeNode?.label ||
    connection.handshake?.hostname ||
    (connection.status === 'connected'
      ? t('sidebar.nodeSwitcher.localDefault')
      : t('sidebar.nodeSwitcher.noDeviceConnected'));

  const showConnectedSubtitle =
    connection.mode === 'remote' ||
    nodes.length > 1 ||
    visibleProfiles.length > 0 ||
    onlineHubNodes.length > 0;

  const subtitle = resolveNodeSubtitle(
    connection.status,
    connection.reconnecting,
    showConnectedSubtitle,
    t,
  );

  const remoteLatencyText =
    connection.status === 'connected' &&
    connection.mode === 'remote' &&
    !connection.reconnecting &&
    typeof connection.latencyMs === 'number'
      ? t('sidebar.nodeSwitcher.latencyMs', { ms: connection.latencyMs })
      : null;

  const indicatorStatus = mapConnectionStatusToIndicator(
    connection.status,
    connection.handshake?.ephemeral,
    connection.reconnecting,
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

  const handleOpenHubManagement = () => {
    handleOpenChange(false);
    if (onOpenNodes) {
      onOpenNodes();
      return;
    }
    if (connection.status === 'connected' && activeNodeId) {
      useUiStore.getState().openSettingsModal('devices', 'settings-row-verdorhub');
      return;
    }
    void navigate({ to: '/connect', search: { mode: 'hub' } });
  };

  const handleConnectLocalPersistent = async () => {
    handleOpenChange(false);
    try {
      const next = await connect({ mode: 'persistent', autoStart: true });
      const nodeId = useConnectionStore.getState().activeNodeId;
      if (next.status === 'connected' && !next.error && nodeId) {
        void navigate({ to: '/nodes/$nodeId', params: { nodeId } });
      } else if (next.error || next.status === 'error') {
        pushToast(
          next.status === 'connected'
            ? t('sidebar.nodeSwitcher.toastSwitchPersistentKept')
            : t('sidebar.nodeSwitcher.toastConnectPersistentFailed'),
          'error',
        );
      }
    } catch {
      pushToast(t('sidebar.nodeSwitcher.toastConnectPersistentFailed'), 'error');
    }
  };

  const handleConnectLocalEphemeral = async () => {
    handleOpenChange(false);
    try {
      const next = await connect({ mode: 'ephemeral' });
      const nodeId = useConnectionStore.getState().activeNodeId;
      if (next.status === 'connected' && !next.error && nodeId) {
        void navigate({ to: '/nodes/$nodeId', params: { nodeId } });
      } else if (next.error || next.status === 'error') {
        pushToast(
          next.status === 'connected'
            ? t('sidebar.nodeSwitcher.toastSwitchEphemeralKept')
            : t('sidebar.nodeSwitcher.toastConnectEphemeralFailed'),
          'error',
        );
      }
    } catch {
      pushToast(t('sidebar.nodeSwitcher.toastConnectEphemeralFailed'), 'error');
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
        if (next.status === 'connected' && !next.error && nodeId) {
          void navigate({ to: '/nodes/$nodeId', params: { nodeId } });
        } else if (next.error || next.status === 'error') {
          pushToast(
            next.status === 'connected'
              ? t('sidebar.nodeSwitcher.toastSwitchProfileKept', { name: profile.name })
              : t('sidebar.nodeSwitcher.toastConnectProfileFailed', { name: profile.name }),
            'error',
          );
        }
      } catch {
        pushToast(
          t('sidebar.nodeSwitcher.toastConnectProfileFailed', { name: profile.name }),
          'error',
        );
      }
      return;
    }

    handleManageNodes();
  };

  const handleSelectExistingNode = (nodeId: string) => {
    handleOpenChange(false);
    setActiveNode(nodeId);
    void navigate({ to: '/nodes/$nodeId', params: { nodeId } });
  };

  // 同账号 Hub 在线设备一键热切换（受 TOFU 公钥变更高危弹窗保护）
  const handleSelectHubNode = async (node: HubNodeInfo) => {
    const hub = getVerdorClient().hub;
    if (!hub || switchingHubKey) return;
    const nodeKey = `${node.hubUrl ?? ''}::${node.daemonId}`;
    setSwitchingHubKey(nodeKey);
    try {
      const result = await hub.connectNode(
        node.daemonId,
        node.hubUrl ? { hubUrl: node.hubUrl } : undefined,
      );
      if (result.ok) {
        handleOpenChange(false);
        applyConnectionState(result.connectionState);
        const targetNodeId = useConnectionStore.getState().activeNodeId || result.daemonId;
        pushToast(
          t('sidebar.nodeSwitcher.toastSwitchedHubDevice', {
            name: node.hostname || node.daemonId,
          }),
        );
        void navigate({ to: '/nodes/$nodeId', params: { nodeId: targetNodeId } });
        return;
      }
      if (result.mismatch) {
        handleOpenChange(false);
        setMismatchError(null);
        setMismatchState({
          mismatch: result.mismatch,
          deviceName: node.hostname || node.daemonId,
          hubUrl: node.hubUrl,
        });
        return;
      }
      pushToast(
        result.error ||
          t('sidebar.nodeSwitcher.toastSwitchHubDeviceFailed', {
            name: node.hostname || node.daemonId,
          }),
        'error',
      );
    } catch (err) {
      pushToast(
        formatHubErrorMessage(
          err,
          t('sidebar.nodeSwitcher.toastSwitchHubDeviceFailed', {
            name: node.hostname || node.daemonId,
          }),
        ),
        'error',
      );
    } finally {
      setSwitchingHubKey(null);
    }
  };

  const handleConfirmTrustMismatch = async (mismatch: HubPubKeyMismatchDetail) => {
    const hub = getVerdorClient().hub;
    if (!hub) return;
    setMismatchReconnecting(true);
    setMismatchError(null);
    const targetHubUrl = mismatch.hubUrl || mismatchState?.hubUrl;
    try {
      const result = await hub.connectNode(mismatch.daemonId, {
        ...(targetHubUrl ? { hubUrl: targetHubUrl } : {}),
        trustNewPubKey: true,
        expectedPubKeyB64: mismatch.actualPubKeyB64,
      });
      if (result.ok) {
        const label = mismatchState?.deviceName || mismatch.daemonId;
        setMismatchState(null);
        applyConnectionState(result.connectionState);
        const targetNodeId = useConnectionStore.getState().activeNodeId || result.daemonId;
        pushToast(t('sidebar.nodeSwitcher.toastTrustedAndSwitched', { name: label }));
        void navigate({ to: '/nodes/$nodeId', params: { nodeId: targetNodeId } });
        return;
      }
      if (result.mismatch) {
        setMismatchState((prev) => ({
          mismatch: result.mismatch!,
          deviceName: prev?.deviceName || mismatch.daemonId,
          hubUrl: prev?.hubUrl || targetHubUrl,
        }));
        setMismatchError(t('sidebar.nodeSwitcher.mismatchChangedAgain'));
        return;
      }
      setMismatchError(result.error || t('sidebar.nodeSwitcher.mismatchReconnectFailed'));
    } catch (err) {
      setMismatchError(
        formatHubErrorMessage(err, t('sidebar.nodeSwitcher.mismatchTrustAndConnectFailed')),
      );
    } finally {
      setMismatchReconnecting(false);
    }
  };

  const pairedHubSessions = React.useMemo(
    () => hubSessions.filter((item) => item.paired && !item.daemonOnly),
    [hubSessions],
  );
  const isHubPaired = pairedHubSessions.length > 0;
  const primaryHubSession = pairedHubSessions[0] ?? hubSessions[0] ?? null;
  const hasMultipleHubs = pairedHubSessions.length > 1;

  return (
    <>
      <Popover open={open} onOpenChange={handleOpenChange}>
        <PopoverTrigger
          render={
            <button
              type="button"
              data-slot="node-switcher-trigger"
              title={
                subtitle
                  ? remoteLatencyText
                    ? `${displayName} · ${subtitle} · ${remoteLatencyText}`
                    : `${displayName} · ${subtitle}`
                  : displayName
              }
              aria-label={t('sidebar.nodeSwitcher.currentDeviceAria', { name: displayName })}
              className={cn(
                'flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1 text-left tx-fast cursor-pointer hover:bg-sidebar-accent',
                className,
              )}
            />
          }
        >
          <StatusIndicator status={indicatorStatus} size="sm" className="shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[12.5px] font-medium leading-tight text-foreground">
              {displayName}
            </div>
            {subtitle || remoteLatencyText ? (
              <div className="mt-0.5 flex items-center gap-1 truncate text-[10.5px] leading-tight text-muted-foreground">
                {subtitle ? <span className="truncate">{subtitle}</span> : null}
                {subtitle && remoteLatencyText ? <span aria-hidden="true">·</span> : null}
                {remoteLatencyText ? (
                  <span
                    data-slot="node-switcher-latency"
                    className="shrink-0 font-mono tabular-nums text-muted-foreground"
                  >
                    {remoteLatencyText}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>
          <ChevronsUpDown
            className="size-3 shrink-0 text-muted-foreground"
            strokeWidth={1.75}
          />
        </PopoverTrigger>

        <PopoverContent
          side="top"
          align="start"
          sideOffset={8}
          className="popover-glass w-68 p-1.5 text-[12.5px] select-none"
        >
          <div className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
            {t('sidebar.nodeSwitcher.switchDeviceHeading')}
          </div>

          <div className="space-y-0.5">
            {capabilities.canProbeLocalDaemon ? (
              <button
                type="button"
                data-slot="node-switcher-local-persistent"
                onClick={() => void handleConnectLocalPersistent()}
                className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left tx-fast cursor-pointer hover:bg-accent"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Laptop className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-foreground">
                      {t('sidebar.nodeSwitcher.localPersistentTitle')}
                    </span>
                    <span className="block truncate text-[11px] text-muted-foreground">
                      {t('sidebar.nodeSwitcher.localPersistentDesc')}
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
                className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left tx-fast cursor-pointer hover:bg-accent"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Sparkles className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-foreground">
                      {t('sidebar.nodeSwitcher.localEphemeralTitle')}
                    </span>
                    <span className="block truncate text-[11px] text-muted-foreground">
                      {t('sidebar.nodeSwitcher.localEphemeralDesc')}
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
                  className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left tx-fast cursor-pointer hover:bg-accent"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Server className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-foreground">{node.label}</span>
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {node.transportLabel || t('sidebar.nodeSwitcher.connected')}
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
                  className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left tx-fast cursor-pointer hover:bg-accent"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Server className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-foreground">
                        {profile.name}
                      </span>
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {profile.address ||
                          profile.sshTarget ||
                          formatProfileTransportLabel(profile.transport, t)}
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

          {/* 已配对 VerdorHub 在线设备一键热切换区 */}
          {isHubPaired ? (
            <div data-slot="node-switcher-hub-section">
              <div className="my-1.5 h-px bg-border" />
              <div className="flex items-center justify-between px-2 py-1 text-[11px] font-medium text-muted-foreground">
                <span className="truncate">{t('sidebar.nodeSwitcher.hubOnlineDevices')}</span>
                {hasMultipleHubs ? (
                  <span className="truncate max-w-[110px]">
                    {t('sidebar.nodeSwitcher.hubServiceCount', {
                      count: pairedHubSessions.length,
                    })}
                  </span>
                ) : primaryHubSession?.clientName || primaryHubSession?.profile?.username ? (
                  <span className="truncate max-w-[110px]">
                    {primaryHubSession.clientName || primaryHubSession.profile?.username}
                  </span>
                ) : null}
              </div>

              {onlineHubNodes.length === 0 ? (
                <div className="px-2 py-1.5 text-[11.5px] text-muted-foreground">
                  {t('sidebar.nodeSwitcher.hubNoOnlineDevices')}
                </div>
              ) : (
                <div className="space-y-0.5">
                  {onlineHubNodes.map((hubNode) => {
                    const nodeKey = `${hubNode.hubUrl ?? ''}::${hubNode.daemonId}`;
                    const isCurrent =
                      connection.status === 'connected' && activeNodeId === hubNode.daemonId;
                    const isSwitching = switchingHubKey === nodeKey;
                    const baseSubLabel =
                      hasMultipleHubs && hubNode.hubUrl
                        ? `${formatHubHost(hubNode.hubUrl)} · ${hubNode.pubKeyFingerprint || t('sidebar.nodeSwitcher.relayOnline')}`
                        : hubNode.pubKeyFingerprint || t('sidebar.nodeSwitcher.relayOnline');
                    const subLabel =
                      isCurrent && connection.reconnecting
                        ? `${baseSubLabel} · ${t('sidebar.nodeSwitcher.reconnecting')}`
                        : isCurrent && remoteLatencyText
                          ? `${baseSubLabel} · ${remoteLatencyText}`
                          : baseSubLabel;
                    return (
                      <button
                        key={nodeKey}
                        type="button"
                        data-slot={`node-switcher-hub-node-${hubNode.daemonId}`}
                        disabled={Boolean(switchingHubKey)}
                        onClick={() => void handleSelectHubNode(hubNode)}
                        className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left tx-fast cursor-pointer hover:bg-accent disabled:opacity-60"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <StatusIndicator
                            status={
                              isCurrent && connection.reconnecting ? 'connecting' : 'connected'
                            }
                            size="sm"
                            className="shrink-0"
                          />
                          <span className="min-w-0">
                            <span className="block truncate font-medium text-foreground">
                              {hubNode.hostname || hubNode.daemonId}
                            </span>
                            <span className="block truncate font-mono text-[10.5px] text-muted-foreground">
                              {subLabel}
                            </span>
                          </span>
                        </span>
                        {isSwitching ? (
                          <Loader2
                            className="size-3.5 shrink-0 animate-spin text-primary"
                            strokeWidth={1.75}
                          />
                        ) : isCurrent ? (
                          <Check className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ) : null}

          <div className="my-1.5 h-px bg-border" />

          <button
            type="button"
            data-slot="node-switcher-hub-manage"
            onClick={handleOpenHubManagement}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            <Radio className="size-3.5 shrink-0" strokeWidth={1.75} />
            <span className="truncate">
              {isHubPaired
                ? t('sidebar.nodeSwitcher.manageHubPairing')
                : t('sidebar.nodeSwitcher.pasteHubPairingLink')}
            </span>
          </button>

          <button
            type="button"
            onClick={handleManageNodes}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            <Settings2 className="size-3.5 shrink-0" strokeWidth={1.75} />
            <span className="truncate">{t('sidebar.nodeSwitcher.manageDevicesAndConnections')}</span>
          </button>
        </PopoverContent>
      </Popover>

      {/* TOFU 公钥变更高危阻断弹窗（热切换 Hub 设备时保护） */}
      <PubKeyMismatchDialog
        open={Boolean(mismatchState)}
        mismatch={mismatchState?.mismatch ?? null}
        deviceName={mismatchState?.deviceName}
        reconnecting={mismatchReconnecting}
        error={mismatchError}
        onCancel={() => {
          setMismatchState(null);
          setMismatchError(null);
        }}
        onConfirmTrust={handleConfirmTrustMismatch}
      />
    </>
  );
};
NodeSwitcher.displayName = 'NodeSwitcher';
