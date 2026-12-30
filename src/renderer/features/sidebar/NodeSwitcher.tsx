/**
 * `[Renderer]` 侧栏底部多设备与视角切换器（支持全部设备混排、单设备视角、Hub 中继与 TOFU 公钥校验，对应 `design/0007`、`design/0057`、`design/0085`）。
 */

import * as React from 'react';
import { useLocation, useNavigate } from '@tanstack/react-router';
import {
  Activity,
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
import type { DeviceRecord } from '@shared/types/index';
import { StatusIndicator, type StatusKind } from '@/components/common';
import { resolveDeviceColorTone } from '@/components/ui/device-color-registry';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { PubKeyMismatchDialog, formatHubErrorMessage } from '@/features/hub';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { presentError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import {
  hasAnyLiveDeviceInStore,
  isDeviceConnected,
  isDeviceLive,
  useConnectionStore,
} from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import {
  resolveDeviceDisplayName,
  resolveDeviceLinkLabel,
  sortDevicesForSwitcher,
} from './deviceDisplayHelpers';

// ==============================
// 导出组件 Props 接口
// ==============================

/**
 * {@link NodeSwitcher} 组件属性。
 */
export interface NodeSwitcherProps {
  /** 点击「管理设备与连接…」时的自定义跳转回调；未传入时默认打开设置「设备与连接」或 `/connect`。 */
  onOpenNodes?: () => void;

  /**
   * 设备视角弹出菜单开启或关闭时的通知回调，用于在悬浮预览态锁定
   * {@link ./SidebarHoverPeek#SidebarHoverPeek | SidebarHoverPeek} 防止指针移入弹出菜单时侧栏折叠。
   */
  onOpenChange?: (open: boolean) => void;

  /** 可选附加触发器按钮类名。 */
  className?: string;
}

// ==============================
// 私有状态映射与文案辅助函数
// ==============================

const AGGREGATE_SECTION_RE = /^\/nodes\/[^/]+\/(projects|artifacts|automations|usage)$/;
const NODE_INDEX_RE = /^\/nodes\/[^/]+\/?$/;

// 将连接存储层的连接状态与无感重连标志映射为通用状态点类型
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

function useSafePathname(): string {
  try {
    return useLocation({ select: (loc) => loc.pathname });
  } catch {
    return '';
  }
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 锚定在侧边栏底部的「设备视角切换器」与多设备并行连/断弹出面板（`design/0085` · `design/0057`）。
 *
 * @remarks
 * - **单本机极简态**：仅存在并连接单台本机设备时保持极简呈现，不展示冗余多设备装饰；
 * - **多设备混用态**：`viewScope === 'all'` 且多台设备在线时展示双色叠点 +「全部设备」+ 在线计数；
 *   聚焦单设备时展示该设备语义色点 + 别名/主机名 + 自然语言链路状态；
 * - **正交视角与独立连/断**：顶部「全部设备」与中部设备行左侧点击仅切换 `viewScope`（未连设备自动并行接入，
 *   绝不断开其余健康设备），右侧提供独立「连接 / 断开」操作按钮，底部直达设置「设备与连接」；
 * - **向下兼容**：当多设备池尚未水合（`devices.length === 0`）时保持原有单节点与 VerdorHub 面板与 TOFU 弹窗保护。
 */
export const NodeSwitcher: React.FC<NodeSwitcherProps> = ({
  onOpenNodes,
  onOpenChange,
  className,
}) => {
  const { t } = useAppTranslation('nav');
  const { t: tCommon } = useAppTranslation('common');
  const navigate = useNavigate();
  const pathname = useSafePathname();
  const [open, setOpen] = React.useState(false);

  const devices = useConnectionStore((s) => s.devices);
  const devicesById = useConnectionStore((s) => s.devicesById);
  const viewScope = useConnectionStore((s) => s.viewScope);
  const setViewScope = useConnectionStore((s) => s.setViewScope);
  const connectDevice = useConnectionStore((s) => s.connectDevice);
  const disconnectDevice = useConnectionStore((s) => s.disconnectDevice);

  const connection = useConnectionStore((s) => s.connection);
  const nodes = useConnectionStore((s) => s.nodes);
  const profiles = useConnectionStore((s) => s.profiles);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const connect = useConnectionStore((s) => s.connect);
  const applyConnectionState = useConnectionStore((s) => s.applyConnectionState);
  const setActiveNode = useConnectionStore((s) => s.setActiveNode);

  const pushToast = useUiStore((s) => s.pushToast);

  const capabilities = getPlatformCapabilities();

  const [busyDeviceIds, setBusyDeviceIds] = React.useState<Record<string, boolean>>({});

  // VerdorHub 多服务在线设备与公钥变更高危阻断状态（兼容单节点旧模式）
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

  const isMultiDevicePool = devices.length > 0;
  const localTitleFallback = t('sidebar.deviceSwitcher.singleLocalTitle');

  const refreshHubNodes = React.useCallback(() => {
    if (useConnectionStore.getState().devices.length > 0) return;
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
    if (open && !isMultiDevicePool) {
      refreshHubNodes();
    }
  }, [isMultiDevicePool, open, refreshHubNodes]);

  React.useEffect(() => {
    if (!open) return;
    useUiStore.getState().setPopoverOpen(true);
    return () => {
      useUiStore.getState().setPopoverOpen(false);
    };
  }, [open]);

  const sortedDevices = React.useMemo(
    () => sortDevicesForSwitcher(devices, localTitleFallback),
    [devices, localTitleFallback],
  );

  const liveDevices = React.useMemo(
    () => sortedDevices.filter((d) => isDeviceLive(d)),
    [sortedDevices],
  );
  const connectedDevices = React.useMemo(
    () => sortedDevices.filter((d) => isDeviceConnected(d)),
    [sortedDevices],
  );

  const isSingleLocalMinimal =
    isMultiDevicePool &&
    devices.length === 1 &&
    devices[0].isLocal &&
    (viewScope === 'all' || viewScope === devices[0].deviceId);

  const showAllDevicesTrigger =
    isMultiDevicePool && viewScope === 'all' && liveDevices.length > 1;

  const focusedPoolDevice: DeviceRecord | null = React.useMemo(() => {
    if (!isMultiDevicePool) return null;
    if (viewScope !== 'all' && devicesById[viewScope]) {
      return devicesById[viewScope];
    }
    return connectedDevices[0] ?? liveDevices[0] ?? sortedDevices[0] ?? null;
  }, [connectedDevices, devicesById, isMultiDevicePool, liveDevices, sortedDevices, viewScope]);

  const stackedPreviewDevices = React.useMemo(() => {
    const source = liveDevices.length >= 2 ? liveDevices : sortedDevices;
    return source.slice(0, 2);
  }, [liveDevices, sortedDevices]);

  // 兼容旧单节点状态计算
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

  const legacyDisplayName =
    activeNode?.label ||
    connection.handshake?.hostname ||
    (connection.status === 'connected'
      ? t('sidebar.nodeSwitcher.localDefault')
      : t('sidebar.nodeSwitcher.noDeviceConnected'));

  const showLegacyConnectedSubtitle =
    connection.mode === 'remote' ||
    nodes.length > 1 ||
    visibleProfiles.length > 0 ||
    onlineHubNodes.length > 0;

  const legacySubtitle = resolveNodeSubtitle(
    connection.status,
    connection.reconnecting,
    showLegacyConnectedSubtitle,
    t,
  );

  const legacyLatencyText =
    connection.status === 'connected' &&
    connection.mode === 'remote' &&
    !connection.reconnecting &&
    typeof connection.latencyMs === 'number'
      ? t('sidebar.nodeSwitcher.latencyMs', { ms: connection.latencyMs })
      : null;

  const legacyIndicatorStatus = mapConnectionStatusToIndicator(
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

  const syncScopeRoute = React.useCallback(
    (nextScope: 'all' | string) => {
      const aggregateMatch = AGGREGATE_SECTION_RE.exec(pathname);
      if (aggregateMatch) {
        const section = aggregateMatch[1];
        void navigate({
          to: `/nodes/$nodeId/${section}` as never,
          params: { nodeId: nextScope } as never,
        });
        return;
      }
      if (NODE_INDEX_RE.test(pathname)) {
        void navigate({
          to: '/nodes/$nodeId',
          params: { nodeId: nextScope },
        });
      }
    },
    [navigate, pathname],
  );

  const handleSelectAllDevices = React.useCallback(() => {
    handleOpenChange(false);
    setViewScope('all');
    syncScopeRoute('all');
  }, [handleOpenChange, setViewScope, syncScopeRoute]);

  const handleParallelConnectDevice = React.useCallback(
    async (deviceId: string) => {
      if (busyDeviceIds[deviceId]) return;
      setBusyDeviceIds((prev) => ({ ...prev, [deviceId]: true }));
      try {
        await connectDevice(deviceId);
      } catch (err) {
        pushToast(presentError(err).message, 'error');
      } finally {
        setBusyDeviceIds((prev) => {
          if (!prev[deviceId]) return prev;
          const next = { ...prev };
          delete next[deviceId];
          return next;
        });
      }
    },
    [busyDeviceIds, connectDevice, pushToast],
  );

  const handleParallelDisconnectDevice = React.useCallback(
    async (deviceId: string) => {
      if (busyDeviceIds[deviceId]) return;
      setBusyDeviceIds((prev) => ({ ...prev, [deviceId]: true }));
      try {
        await disconnectDevice(deviceId);
      } catch (err) {
        pushToast(presentError(err).message, 'error');
      } finally {
        setBusyDeviceIds((prev) => {
          if (!prev[deviceId]) return prev;
          const next = { ...prev };
          delete next[deviceId];
          return next;
        });
      }
    },
    [busyDeviceIds, disconnectDevice, pushToast],
  );

  const handleFocusPoolDevice = React.useCallback(
    (device: DeviceRecord) => {
      handleOpenChange(false);
      setViewScope(device.deviceId);
      if (device.status === 'disconnected' || device.status === 'error') {
        void handleParallelConnectDevice(device.deviceId);
      }
      syncScopeRoute(device.deviceId);
    },
    [handleOpenChange, handleParallelConnectDevice, setViewScope, syncScopeRoute],
  );

  const handleManageNodes = () => {
    handleOpenChange(false);
    if (onOpenNodes) {
      onOpenNodes();
      return;
    }
    const connState = useConnectionStore.getState();
    if (hasAnyLiveDeviceInStore(connState)) {
      useUiStore.getState().openSettingsModal('devices');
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

  // 同账号 Hub 在线设备一键热切换（受 TOFU 公钥变更高危弹窗保护，兼容单节点旧模式）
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

  // 触发器展示内容计算
  const onlineCountDisplay =
    connectedDevices.length > 0 ? connectedDevices.length : liveDevices.length;

  let triggerTitle = legacyDisplayName;
  let triggerSubtitle = legacySubtitle;
  let triggerLatency: string | null = legacyLatencyText;

  if (isMultiDevicePool) {
    if (showAllDevicesTrigger) {
      triggerTitle = t('sidebar.deviceSwitcher.allDevices');
      triggerSubtitle = t('sidebar.deviceSwitcher.onlineCount', { count: onlineCountDisplay });
      triggerLatency = null;
    } else if (focusedPoolDevice) {
      triggerTitle = resolveDeviceDisplayName(focusedPoolDevice, localTitleFallback);
      const isMinimalHealthyLocal =
        isSingleLocalMinimal &&
        focusedPoolDevice.status === 'connected' &&
        !focusedPoolDevice.reconnecting;
      triggerSubtitle = isMinimalHealthyLocal
        ? ''
        : resolveDeviceLinkLabel(focusedPoolDevice, tCommon);
      triggerLatency =
        !isMinimalHealthyLocal &&
        focusedPoolDevice.status === 'connected' &&
        !focusedPoolDevice.isLocal &&
        !focusedPoolDevice.reconnecting &&
        typeof focusedPoolDevice.latencyMs === 'number'
          ? t('sidebar.nodeSwitcher.latencyMs', { ms: focusedPoolDevice.latencyMs })
          : null;
    }
  }

  const triggerTooltip = triggerSubtitle
    ? triggerLatency
      ? `${triggerTitle} · ${triggerSubtitle} · ${triggerLatency}`
      : `${triggerTitle} · ${triggerSubtitle}`
    : triggerTitle;

  const focusedTone = focusedPoolDevice
    ? resolveDeviceColorTone(focusedPoolDevice.colorToken)
    : null;

  return (
    <>
      <Popover open={open} onOpenChange={handleOpenChange}>
        <PopoverTrigger
          render={
            <button
              type="button"
              data-slot="node-switcher-trigger"
              data-view-scope={isMultiDevicePool ? viewScope : undefined}
              data-multi-device={showAllDevicesTrigger ? 'true' : undefined}
              title={triggerTooltip}
              aria-label={t('sidebar.nodeSwitcher.currentDeviceAria', { name: triggerTitle })}
              className={cn(
                'flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1 text-left tx-fast cursor-pointer hover:bg-sidebar-accent',
                className,
              )}
            />
          }
        >
          {showAllDevicesTrigger ? (
            <span
              data-slot="node-switcher-stacked-dots"
              aria-hidden="true"
              className="flex shrink-0 items-center"
            >
              {stackedPreviewDevices.map((dev, index) => {
                const tone = resolveDeviceColorTone(dev.colorToken);
                return (
                  <span
                    key={dev.deviceId}
                    data-slot={`node-switcher-stacked-dot-${index}`}
                    style={{ backgroundColor: tone.dotColor }}
                    className={cn(
                      'size-2.5 shrink-0 rounded-full ring-[1.5px] ring-sidebar',
                      index > 0 && '-ml-1',
                    )}
                  />
                );
              })}
            </span>
          ) : isMultiDevicePool && focusedPoolDevice && !isSingleLocalMinimal && focusedTone ? (
            <span
              data-slot="node-switcher-device-dot"
              aria-hidden="true"
              style={{ backgroundColor: focusedTone.dotColor }}
              className={cn(
                'size-2 shrink-0 rounded-full',
                (focusedPoolDevice.status === 'connecting' || focusedPoolDevice.reconnecting) &&
                  'dot-running',
                (focusedPoolDevice.status === 'disconnected' ||
                  focusedPoolDevice.status === 'error') &&
                  'opacity-45',
              )}
            />
          ) : (
            <StatusIndicator
              status={
                isMultiDevicePool && focusedPoolDevice
                  ? mapConnectionStatusToIndicator(
                      focusedPoolDevice.status,
                      focusedPoolDevice.handshake?.ephemeral,
                      focusedPoolDevice.reconnecting,
                    )
                  : legacyIndicatorStatus
              }
              size="sm"
              className="shrink-0"
            />
          )}

          <div className="min-w-0 flex-1">
            <div className="truncate text-[12.5px] font-medium leading-tight text-foreground">
              {triggerTitle}
            </div>
            {triggerSubtitle || triggerLatency ? (
              <div className="mt-0.5 flex items-center gap-1 truncate text-[10.5px] leading-tight text-muted-foreground">
                {triggerSubtitle ? (
                  <span data-slot="node-switcher-subtitle" className="truncate">
                    {triggerSubtitle}
                  </span>
                ) : null}
                {triggerSubtitle && triggerLatency ? <span aria-hidden="true">·</span> : null}
                {triggerLatency ? (
                  <span
                    data-slot="node-switcher-latency"
                    className="shrink-0 font-mono tabular-nums text-muted-foreground"
                  >
                    {triggerLatency}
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
          className="popover-glass w-72 p-1.5 text-[12.5px] select-none"
        >
          {isMultiDevicePool ? (
            <div data-slot="node-switcher-device-scope-menu" className="space-y-0.5">
              {/* 顶项：全部设备（多设备存在时展示） */}
              {devices.length > 1 ? (
                <>
                  <button
                    type="button"
                    data-slot="node-switcher-scope-all"
                    aria-pressed={viewScope === 'all'}
                    onClick={handleSelectAllDevices}
                    className={cn(
                      'flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left tx-fast cursor-pointer hover:bg-accent',
                      viewScope === 'all' && 'bg-accent/70',
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span aria-hidden="true" className="flex shrink-0 items-center">
                        {stackedPreviewDevices.map((dev, index) => (
                          <span
                            key={dev.deviceId}
                            style={{
                              backgroundColor: resolveDeviceColorTone(dev.colorToken).dotColor,
                            }}
                            className={cn(
                              'size-2 shrink-0 rounded-full ring-[1.5px] ring-popover',
                              index > 0 && '-ml-0.5',
                            )}
                          />
                        ))}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate font-medium text-foreground">
                          {t('sidebar.deviceSwitcher.allDevices')}
                        </span>
                        <span className="block truncate text-[11px] text-muted-foreground">
                          {t('sidebar.deviceSwitcher.onlineCount', { count: onlineCountDisplay })}
                        </span>
                      </span>
                    </span>
                    {viewScope === 'all' ? (
                      <Check className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} />
                    ) : null}
                  </button>
                  <div className="my-1 h-px bg-border/60" />
                </>
              ) : null}

              {/* 中部：全部统一归并设备清单（左点聚焦且未连自动并行接入，右置独立连/断开关） */}
              <div data-slot="node-switcher-device-list" className="max-h-64 space-y-0.5 overflow-y-auto">
                {sortedDevices.map((device) => {
                  const tone = resolveDeviceColorTone(device.colorToken);
                  const deviceName = resolveDeviceDisplayName(device, localTitleFallback);
                  const linkLabel = resolveDeviceLinkLabel(device, tCommon);
                  const isFocused = viewScope === device.deviceId;
                  const isLive = isDeviceLive(device);
                  const isBusy =
                    Boolean(busyDeviceIds[device.deviceId]) || device.status === 'connecting';
                  const latencyText =
                    device.status === 'connected' &&
                    !device.isLocal &&
                    !device.reconnecting &&
                    typeof device.latencyMs === 'number'
                      ? t('sidebar.nodeSwitcher.latencyMs', { ms: device.latencyMs })
                      : null;

                  return (
                    <div
                      key={device.deviceId}
                      data-slot={`node-switcher-device-${device.deviceId}`}
                      data-device-status={device.status}
                      className={cn(
                        'flex items-center gap-1 rounded-md pr-1 tx-fast hover:bg-accent/70',
                        isFocused && 'bg-accent/60',
                      )}
                    >
                      <button
                        type="button"
                        data-slot={`node-switcher-focus-${device.deviceId}`}
                        title={t('sidebar.deviceSwitcher.focusDevice')}
                        onClick={() => handleFocusPoolDevice(device)}
                        className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left cursor-pointer"
                      >
                        <span
                          data-slot={`node-switcher-dot-${device.deviceId}`}
                          aria-hidden="true"
                          style={{ backgroundColor: tone.dotColor }}
                          className={cn(
                            'size-2 shrink-0 rounded-full',
                            (device.status === 'connecting' || device.reconnecting) &&
                              'dot-running',
                            !isLive && device.status !== 'connecting' && 'opacity-40',
                          )}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5">
                            <span
                              className={cn(
                                'truncate font-medium',
                                isLive ? 'text-foreground' : 'text-muted-foreground',
                              )}
                            >
                              {deviceName}
                            </span>
                            {isFocused ? (
                              <Check
                                className="size-3 shrink-0 text-emphasis"
                                strokeWidth={1.85}
                              />
                            ) : null}
                          </span>
                          <span className="mt-0.5 flex items-center gap-1 truncate text-[10.5px] text-muted-foreground">
                            <span className="truncate">{linkLabel}</span>
                            {latencyText ? (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="shrink-0 font-mono tabular-nums">
                                  {latencyText}
                                </span>
                              </>
                            ) : null}
                          </span>
                        </span>
                      </button>

                      <button
                        type="button"
                        data-slot={`node-switcher-toggle-${device.deviceId}`}
                        disabled={isBusy}
                        onClick={(event) => {
                          event.stopPropagation();
                          if (isLive) {
                            void handleParallelDisconnectDevice(device.deviceId);
                          } else {
                            void handleParallelConnectDevice(device.deviceId);
                          }
                        }}
                        className={cn(
                          'inline-flex h-6 shrink-0 items-center justify-center rounded-md px-2 text-[11px] font-medium tx-fast cursor-pointer disabled:pointer-events-none disabled:opacity-50',
                          isLive
                            ? 'text-muted-foreground hover:bg-background/80 hover:text-foreground'
                            : 'bg-foreground/[0.06] text-foreground hover:bg-foreground/[0.11]',
                        )}
                      >
                        {isBusy ? (
                          <Loader2 className="size-3 animate-spin" strokeWidth={1.85} />
                        ) : isLive ? (
                          t('sidebar.deviceSwitcher.disconnectDevice')
                        ) : (
                          t('sidebar.deviceSwitcher.connectDevice')
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>

              <div className="my-1.5 h-px bg-border/60" />

              {/* 底行：打开原生只读任务管理器（design/0101）与设置「设备与连接」 */}
              <button
                type="button"
                data-slot="node-switcher-open-task-manager"
                onClick={() => {
                  setOpen(false);
                  const targetNodeId =
                    (viewScope !== 'all' && devicesById[viewScope] ? viewScope : undefined) ??
                    focusedPoolDevice?.deviceId ??
                    activeNodeId ??
                    undefined;
                  void getVerdorClient()
                    .openTaskManager?.(targetNodeId)
                    .catch(() => {});
                }}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              >
                <Activity className="size-3.5 shrink-0" strokeWidth={1.75} />
                <span className="truncate">{t('sidebar.nodeSwitcher.openTaskManager')}</span>
              </button>

              <button
                type="button"
                data-slot="node-switcher-manage-devices"
                onClick={handleManageNodes}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              >
                <Settings2 className="size-3.5 shrink-0" strokeWidth={1.75} />
                <span className="truncate">{t('sidebar.deviceSwitcher.manageDevices')}</span>
              </button>
            </div>
          ) : (
            <>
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
                      <Laptop
                        className="size-3.5 shrink-0 text-muted-foreground"
                        strokeWidth={1.75}
                      />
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
                      <Check className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} />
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
                      <Sparkles
                        className="size-3.5 shrink-0 text-muted-foreground"
                        strokeWidth={1.75}
                      />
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
                      <Check className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} />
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
                        <Server
                          className="size-3.5 shrink-0 text-muted-foreground"
                          strokeWidth={1.75}
                        />
                        <span className="min-w-0">
                          <span className="block truncate font-medium text-foreground">
                            {node.label}
                          </span>
                          <span className="block truncate text-[11px] text-muted-foreground">
                            {node.transportLabel || t('sidebar.nodeSwitcher.connected')}
                          </span>
                        </span>
                      </span>
                      {node.nodeId === activeNodeId ? (
                        <Check className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} />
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
                        <Server
                          className="size-3.5 shrink-0 text-muted-foreground"
                          strokeWidth={1.75}
                        />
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
                        <Check className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} />
                      ) : null}
                    </button>
                  );
                })}
              </div>

              {/* 已配对 VerdorHub 在线设备一键热切换区（兼容单节点模式） */}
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
                            : isCurrent && legacyLatencyText
                              ? `${baseSubLabel} · ${legacyLatencyText}`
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
                                className="size-3.5 shrink-0 animate-spin text-emphasis"
                                strokeWidth={1.75}
                              />
                            ) : isCurrent ? (
                              <Check
                                className="size-3.5 shrink-0 text-emphasis"
                                strokeWidth={1.75}
                              />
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
                data-slot="node-switcher-open-task-manager"
                onClick={() => {
                  setOpen(false);
                  void getVerdorClient()
                    .openTaskManager?.(activeNodeId ?? undefined)
                    .catch(() => {});
                }}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              >
                <Activity className="size-3.5 shrink-0" strokeWidth={1.75} />
                <span className="truncate">{t('sidebar.nodeSwitcher.openTaskManager')}</span>
              </button>

              <button
                type="button"
                onClick={handleManageNodes}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              >
                <Settings2 className="size-3.5 shrink-0" strokeWidth={1.75} />
                <span className="truncate">
                  {t('sidebar.nodeSwitcher.manageDevicesAndConnections')}
                </span>
              </button>
            </>
          )}
        </PopoverContent>
      </Popover>

      {/* TOFU 公钥变更高危阻断弹窗（兼容单节点热切换 Hub 设备时保护） */}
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
