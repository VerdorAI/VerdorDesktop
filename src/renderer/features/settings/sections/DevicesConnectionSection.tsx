/**
 * `[Renderer]` 设置页面「设备与连接」分区面板。
 *
 * @remarks
 * 聚焦「当前有多少台电脑连接到这里、当前使用哪台、一键切换或接入新设备」，
 * 采用开放式平铺列表（每台电脑仅展示一次，彻底移除本机启动方式、重复本机卡与服务更新面板；
 * 本机服务运行方式与双端更新统一归口于「关于与更新」）：
 * 1. `settings-row-device-nodes`：已连接电脑总览计数、本机与远端电脑统一清单、可折叠「添加远端设备」表单；
 * 2. `settings-row-verdorhub`：VerdorHub 账号配对与中继设备接入。
 */

import * as React from 'react';
import {
  Globe,
  Laptop,
  Plus,
  Radio,
  RefreshCw,
  Server,
  Trash2,
} from 'lucide-react';
import type { DaemonBootstrapState } from '@shared/contracts/desktop-api';
import type { RemoteNodeProfile } from '@shared/types/index';
import { AsyncActionButton, StatusIndicator } from '@/components/common';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import { Button } from '@/components/ui/button';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { HubAccountCard } from '@/features/connection';
import { DaemonBootstrapBanner } from '@/features/connection/DaemonBootstrapBanner';
import {
  TRANSPORT_LABEL,
  buildProfileOnlyPayload,
  buildRemoteConnectionConfig,
  type DirectRemoteTab,
  type RemoteNodeFormValues,
} from '@/features/connection/remoteNodeConfig';
import { RemoteNodeForms } from '@/features/connection/RemoteNodeForms';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform';
import { supportsTransport } from '@/platform/capabilities';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { useSettingsInnerEscape } from '../SettingsModal';
import { SettingsGroupCard, SettingsSectionDivider } from '../components/SettingRow';

// ==============================
// 导出属性契约与内部表单常量
// ==============================

/** {@link DevicesConnectionSection} 组件输入属性。 */
export interface DevicesConnectionSectionProps {
  /** 可选：来自跨分组搜索或外部入口的定位聚焦行标识。 */
  readonly focusRowId?: string | null;
}

const EMPTY_REMOTE_FORM_VALUES: RemoteNodeFormValues = {
  profileId: '',
  profileName: '',
  address: '',
  certSha256: '',
  serverName: '',
  bearerToken: '',
  sshTarget: '',
  remoteSocketPath: '',
  sshPort: '',
  identityFile: '',
};

// ==============================
// 导出设备与连接设置分区组件
// ==============================

/**
 * `[Renderer]` 设置页面「设备与连接」分区面板。
 */
export const DevicesConnectionSection: React.FC<DevicesConnectionSectionProps> = ({
  focusRowId,
}) => {
  const { t } = useAppTranslation('settings');
  const connection = useConnectionStore((s) => s.connection);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const nodes = useConnectionStore((s) => s.nodes);
  const profiles = useConnectionStore((s) => s.profiles);
  const probeResult = useConnectionStore((s) => s.probeResult);
  const connect = useConnectionStore((s) => s.connect);
  const hydrateConnectionState = useConnectionStore((s) => s.hydrateConnectionState);
  const loadProfiles = useConnectionStore((s) => s.loadProfiles);
  const probeLocalDaemon = useConnectionStore((s) => s.probeLocalDaemon);
  const saveProfile = useConnectionStore((s) => s.saveProfile);
  const deleteProfile = useConnectionStore((s) => s.deleteProfile);

  const localLaunchMode = useUiStore((s) => s.localLaunchMode);
  const pushToast = useUiStore((s) => s.pushToast);

  const capabilities = getPlatformCapabilities();
  const canUseLocalRuntime = capabilities.canProbeLocalDaemon || capabilities.canSpawnSidecar;
  const nodeKey = activeNodeId || connection.endpointAddress || 'default';

  const updater = React.useMemo(() => {
    try {
      return getVerdorClient().updater;
    } catch {
      return undefined;
    }
  }, []);

  // 仅在本机服务尚未就绪（缺失/下载/校验/失败）时按需展示引导横幅
  const [bootstrapState, setBootstrapState] = React.useState<DaemonBootstrapState | null>(null);
  const [selectBinaryError, setSelectBinaryError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!updater || !canUseLocalRuntime) {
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
  }, [canUseLocalRuntime, updater]);

  // 节点切换 / 档案连接 / 中继刷新单调代次守卫与错误反馈
  const [connectingLocal, setConnectingLocal] = React.useState(false);
  const [remoteActionError, setRemoteActionError] = React.useState<string | null>(null);
  const [refreshingHub, setRefreshingHub] = React.useState(false);
  const [hubRefreshSignal, setHubRefreshSignal] = React.useState(0);
  const actionGenRef = React.useRef(0);
  const activeNodeKeyRef = React.useRef(nodeKey);
  activeNodeKeyRef.current = nodeKey;

  // 远端添加表单状态（按平台能力严格裁剪可用传输协议）
  const availableTabs = React.useMemo<DirectRemoteTab[]>(() => {
    const tabs: DirectRemoteTab[] = [];
    if (supportsTransport(capabilities, 'connect_https')) tabs.push('connect_https');
    if (supportsTransport(capabilities, 'direct_tcp')) tabs.push('direct_tcp');
    if (capabilities.canUseSshTunnel && supportsTransport(capabilities, 'ssh_tunnel')) {
      tabs.push('ssh_tunnel');
    }
    return tabs;
  }, [capabilities]);

  const [transport, setTransport] = React.useState<DirectRemoteTab>(
    () => availableTabs[0] ?? 'connect_https',
  );
  const [addFormOpen, setAddFormOpen] = React.useState(false);
  const [formValues, setFormValues] =
    React.useState<RemoteNodeFormValues>(EMPTY_REMOTE_FORM_VALUES);
  const [formError, setFormError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!availableTabs.includes(transport)) {
      setTransport(availableTabs[0] ?? 'connect_https');
    }
  }, [availableTabs, transport]);

  React.useEffect(() => {
    if (focusRowId === 'settings-row-add-device') {
      setAddFormOpen(true);
    }
  }, [focusRowId]);

  React.useEffect(() => {
    let cancelled = false;
    void loadProfiles().catch(() => {
      if (cancelled) return;
    });
    return () => {
      cancelled = true;
    };
  }, [loadProfiles]);

  React.useEffect(() => {
    setRemoteActionError(null);
    return () => {
      actionGenRef.current += 1;
    };
  }, [nodeKey]);

  useSettingsInnerEscape(addFormOpen, () => {
    setAddFormOpen(false);
    setFormError(null);
  });

  const directProfiles = React.useMemo(
    () =>
      profiles.filter(
        (p) =>
          p.transport !== 'hub_zk_relay' && supportsTransport(capabilities, p.transport),
      ),
    [capabilities, profiles],
  );

  // 除本机与直连档案外，统计其余已接入的活跃/历史节点（如 VerdorHub 中继电脑）
  const extraRemoteNodes = React.useMemo(() => {
    return nodes.filter((node) => {
      if (node.mode === 'ephemeral' || node.mode === 'persistent') {
        return false;
      }
      const matchedProfile = directProfiles.some(
        (profile) =>
          profile.id === node.nodeId ||
          profile.name === node.label ||
          (profile.address && profile.address === node.endpointAddress) ||
          (profile.sshTarget && profile.sshTarget === node.endpointAddress),
      );
      return !matchedProfile;
    });
  }, [directProfiles, nodes]);

  const isLocalActive =
    connection.status === 'connected' &&
    (connection.mode === 'ephemeral' || connection.mode === 'persistent');

  const localComputerName =
    (isLocalActive ? connection.handshake?.hostname : undefined) ||
    probeResult?.handshake?.hostname ||
    t('sections.devices.localComputerDefaultName');

  const totalComputerCount =
    (canUseLocalRuntime ? 1 : 0) + directProfiles.length + extraRemoteNodes.length;

  const connectedComputerCount = React.useMemo(() => {
    let count = 0;
    if (isLocalActive) count += 1;
    for (const profile of directProfiles) {
      if (
        connection.status === 'connected' &&
        connection.endpointAddress === (profile.address || profile.sshTarget)
      ) {
        count += 1;
      }
    }
    for (const node of extraRemoteNodes) {
      if (node.status === 'connected') {
        count += 1;
      }
    }
    if (count === 0 && connection.status === 'connected') {
      return 1;
    }
    return count;
  }, [connection.endpointAddress, connection.status, directProfiles, extraRemoteNodes, isLocalActive]);

  const effectiveBootstrap: DaemonBootstrapState | null = React.useMemo(() => {
    if (!canUseLocalRuntime || !updater) return null;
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
  }, [bootstrapState, canUseLocalRuntime, probeResult, updater]);

  const handleFieldChange = React.useCallback(
    <K extends keyof RemoteNodeFormValues>(field: K, value: RemoteNodeFormValues[K]) => {
      setFormValues((prev) => ({ ...prev, [field]: value }));
    },
    [],
  );

  const resetRemoteForm = React.useCallback(() => {
    setFormValues(EMPTY_REMOTE_FORM_VALUES);
    setFormError(null);
  }, []);

  const handleConnectLocal = React.useCallback(async () => {
    if (!canUseLocalRuntime || connectingLocal) return;
    const gen = ++actionGenRef.current;
    setConnectingLocal(true);
    setRemoteActionError(null);
    try {
      const targetConfig =
        localLaunchMode === 'persistent' && capabilities.canProbeLocalDaemon
          ? ({ mode: 'persistent', autoStart: true } as const)
          : capabilities.canSpawnSidecar
            ? ({ mode: 'ephemeral' } as const)
            : ({ mode: 'persistent', autoStart: true } as const);
      const next = await connect(targetConfig);
      if (actionGenRef.current !== gen) return;
      if (next.status === 'connected' && !next.error) {
        pushToast(t('sections.devices.toasts.switchedToLocal'));
      } else if (next.error) {
        setRemoteActionError(next.error);
      }
    } catch (err) {
      if (actionGenRef.current !== gen) return;
      setRemoteActionError(err instanceof Error ? err.message : String(err));
    } finally {
      if (actionGenRef.current === gen) {
        setConnectingLocal(false);
      }
    }
  }, [
    canUseLocalRuntime,
    capabilities.canProbeLocalDaemon,
    capabilities.canSpawnSidecar,
    connect,
    connectingLocal,
    localLaunchMode,
    pushToast,
    t,
  ]);

  const handleBootstrapDownload = React.useCallback(() => {
    if (!updater) return;
    setSelectBinaryError(null);
    setRemoteActionError(null);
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
  }, [probeLocalDaemon, probeResult?.daemonBinaryPath, updater]);

  const handleSelectLocalBinary = React.useCallback(() => {
    if (!updater) return;
    setSelectBinaryError(null);
    setRemoteActionError(null);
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
  }, [probeLocalDaemon, updater]);

  const loadProfileIntoForm = React.useCallback(
    (profile: RemoteNodeProfile) => {
      if (profile.transport === 'hub_zk_relay') return;
      if (
        (profile.transport === 'connect_https' ||
          profile.transport === 'direct_tcp' ||
          profile.transport === 'ssh_tunnel') &&
        availableTabs.includes(profile.transport)
      ) {
        setTransport(profile.transport);
      }
      setFormValues({
        profileId: profile.id,
        profileName: profile.name,
        address: profile.address ?? '',
        certSha256: profile.certSha256 ?? '',
        serverName: profile.serverName ?? '',
        bearerToken: '',
        sshTarget: profile.sshTarget ?? '',
        remoteSocketPath: profile.remoteSocketPath ?? '',
        sshPort: profile.sshPort ? String(profile.sshPort) : '',
        identityFile: profile.identityFile ?? '',
      });
      setFormError(null);
      setAddFormOpen(true);
    },
    [availableTabs],
  );

  const handleQuickConnectProfile = React.useCallback(
    async (profile: RemoteNodeProfile) => {
      if (!supportsTransport(capabilities, profile.transport)) return;
      if (profile.transport === 'ssh_tunnel' && profile.sshTarget && profile.remoteSocketPath) {
        const gen = ++actionGenRef.current;
        setRemoteActionError(null);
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
          if (actionGenRef.current !== gen) return;
          if (next.status === 'connected' && !next.error) {
            pushToast(t('sections.devices.toasts.switchedToRemote', { name: profile.name }));
          } else if (next.error) {
            setRemoteActionError(next.error);
          }
        } catch (err) {
          if (actionGenRef.current !== gen) return;
          setRemoteActionError(err instanceof Error ? err.message : String(err));
        }
        return;
      }
      loadProfileIntoForm(profile);
    },
    [capabilities, connect, loadProfileIntoForm, pushToast, t],
  );

  const handleSaveOnly = React.useCallback(async () => {
    setFormError(null);
    const built = buildProfileOnlyPayload(transport, formValues);
    if (!built.ok) {
      setFormError(built.error);
      return;
    }
    const gen = ++actionGenRef.current;
    try {
      await saveProfile(built.profilePayload);
      if (actionGenRef.current !== gen) return;
      resetRemoteForm();
      setAddFormOpen(false);
      pushToast(t('sections.devices.toasts.profileSaved', { name: built.profilePayload.name }));
    } catch (err) {
      if (actionGenRef.current !== gen) return;
      setFormError(err instanceof Error ? err.message : String(err));
    }
  }, [formValues, pushToast, resetRemoteForm, saveProfile, t, transport]);

  const handleConnectSubmit = React.useCallback(async () => {
    setFormError(null);
    const built = buildRemoteConnectionConfig(transport, formValues);
    if (!built.ok) {
      setFormError(built.error);
      return;
    }
    const gen = ++actionGenRef.current;
    try {
      await saveProfile(built.profilePayload).catch(() => {});
      if (actionGenRef.current !== gen) return;
      const next = await connect(built.config);
      if (actionGenRef.current !== gen) return;
      if (next.status === 'connected' && !next.error) {
        resetRemoteForm();
        setAddFormOpen(false);
        pushToast(
          t('sections.devices.toasts.connectedToRemote', { name: built.profilePayload.name }),
        );
      } else if (next.error) {
        setFormError(next.error);
      }
    } catch (err) {
      if (actionGenRef.current !== gen) return;
      setFormError(err instanceof Error ? err.message : String(err));
    }
  }, [connect, formValues, pushToast, resetRemoteForm, saveProfile, t, transport]);

  const handleDeleteProfile = React.useCallback(
    async (profileId: string) => {
      const gen = ++actionGenRef.current;
      setRemoteActionError(null);
      try {
        await deleteProfile(profileId);
        if (actionGenRef.current !== gen) return;
        pushToast(t('sections.devices.toasts.profileDeleted'));
      } catch (err) {
        if (actionGenRef.current !== gen) return;
        setRemoteActionError(err instanceof Error ? err.message : String(err));
      }
    },
    [deleteProfile, pushToast, t],
  );

  const handleRefreshHubStatus = React.useCallback(async () => {
    const gen = ++actionGenRef.current;
    const expectedNodeKey = activeNodeKeyRef.current;
    setRefreshingHub(true);
    setRemoteActionError(null);
    setHubRefreshSignal((prev) => prev + 1);
    try {
      await hydrateConnectionState();
      if (actionGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) return;
      const storeErr = useConnectionStore.getState().lastError;
      if (storeErr) {
        setRemoteActionError(storeErr);
      } else {
        pushToast(t('sections.devices.toasts.hubRefreshed'));
      }
    } catch (err) {
      if (actionGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) return;
      setRemoteActionError(err instanceof Error ? err.message : String(err));
    } finally {
      if (actionGenRef.current === gen && activeNodeKeyRef.current === expectedNodeKey) {
        setRefreshingHub(false);
      }
    }
  }, [hydrateConnectionState, pushToast, t]);

  return (
    <div data-slot="settings-section-devices" className="flex flex-col gap-6">
      {/* 1. 已连接电脑与执行设备清单（开放式平铺，每台电脑只出现一次） */}
      <section
        data-slot="settings-device-nodes-card"
        data-settings-row-id="settings-row-device-nodes"
        className={cn(
          'space-y-3 select-none',
          focusRowId === 'settings-row-device-nodes' && 'settings-row-focus-pulse rounded-lg',
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 className="text-[15.5px] font-semibold leading-6 tracking-[-0.015em] text-foreground">
              {t('sections.devices.title')}
            </h2>
            <StatusMicroBadge
              tone={connectedComputerCount > 0 ? 'primary' : 'muted'}
              data-slot="settings-devices-summary-badge"
              className="tabular"
            >
              {connectedComputerCount > 0
                ? t('sections.devices.summaryConnected', {
                    connected: connectedComputerCount,
                    total: totalComputerCount,
                  })
                : t('sections.devices.summaryTotal', { total: totalComputerCount })}
            </StatusMicroBadge>
          </div>

          <Button
            type="button"
            variant={addFormOpen ? 'secondary' : 'outline'}
            size="sm"
            data-slot="settings-toggle-add-device-btn"
            onClick={() => {
              if (addFormOpen) {
                resetRemoteForm();
                setAddFormOpen(false);
              } else {
                setAddFormOpen(true);
              }
            }}
            className="h-7 shrink-0 gap-1.5 px-2.5 text-[12px]"
          >
            <Plus className="size-3.5" strokeWidth={1.75} />
            <span>
              {addFormOpen
                ? t('sections.devices.collapseAddForm')
                : t('sections.devices.addRemoteDevice')}
            </span>
          </Button>
        </div>

        {/* 仅在桌面端本机服务二进制缺失或引导下载时按需展示恢复提示 */}
        {effectiveBootstrap && updater ? (
          <DaemonBootstrapBanner
            bootstrap={effectiveBootstrap}
            selectError={selectBinaryError}
            onRetryDownload={handleBootstrapDownload}
            onSelectLocalBinary={handleSelectLocalBinary}
          />
        ) : null}

        {/* 统一电脑平铺清单 */}
        <div data-slot="settings-devices-list" className="flex flex-col">
          {/* 本机电脑（仅桌面端显示，且全局唯一一行） */}
          {canUseLocalRuntime ? (
            <div
              data-slot="settings-active-device-banner"
              className="-mx-3 flex min-h-[64px] items-center justify-between gap-4 rounded-lg px-3 py-2.5 tx-fast hover:bg-accent/40"
            >
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <span
                  aria-hidden="true"
                  className={cn(
                    'flex size-8 shrink-0 items-center justify-center rounded-lg border',
                    isLocalActive
                      ? 'border-primary/25 bg-primary/10 text-primary'
                      : 'border-border/75 bg-muted/45 text-muted-foreground',
                  )}
                >
                  <Laptop className="size-4" strokeWidth={1.75} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-[14px] font-medium leading-5 text-foreground">
                      {localComputerName}
                    </span>
                    <StatusIndicator
                      status={
                        isLocalActive
                          ? 'connected'
                          : connection.status === 'connecting' &&
                              (connection.mode === 'ephemeral' || connection.mode === 'persistent')
                            ? 'connecting'
                            : 'idle'
                      }
                    />
                  </div>
                  <div className="mt-0.5 truncate text-[12.5px] leading-5 text-muted-foreground">
                    {isLocalActive
                      ? t('sections.devices.localStatusActive')
                      : connection.status === 'connecting'
                        ? t('sections.devices.localStatusConnecting')
                        : t('sections.devices.localStatusDisconnected')}
                  </div>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {isLocalActive ? (
                  <StatusMicroBadge tone="primary">
                    {t('sections.devices.currentUseBadge')}
                  </StatusMicroBadge>
                ) : (
                  <AsyncActionButton
                    variant="outline"
                    size="sm"
                    data-slot="settings-connect-local-btn"
                    loading={connectingLocal}
                    loadingText={t('sections.devices.connecting')}
                    onClick={handleConnectLocal}
                    className="h-7 px-2.5 text-[12px]"
                  >
                    {t('sections.devices.switchToLocal')}
                  </AsyncActionButton>
                )}
              </div>
            </div>
          ) : null}

          {/* 其余非档案直连的已接入远端电脑（如 VerdorHub 中继电脑） */}
          {extraRemoteNodes.map((node) => {
            const isActiveNode =
              connection.status === 'connected' && activeNodeId === node.nodeId;
            return (
              <div
                key={node.nodeId}
                data-slot="settings-device-remote-node-row"
                className="-mx-3 flex min-h-[64px] items-center justify-between gap-4 rounded-lg px-3 py-2.5 tx-fast hover:bg-accent/40"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <span
                    aria-hidden="true"
                    className={cn(
                      'flex size-8 shrink-0 items-center justify-center rounded-lg border',
                      isActiveNode
                        ? 'border-primary/25 bg-primary/10 text-primary'
                        : 'border-border/75 bg-muted/45 text-muted-foreground',
                    )}
                  >
                    <Server className="size-4" strokeWidth={1.75} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-[14px] font-medium leading-5 text-foreground">
                        {node.hostname || node.label}
                      </span>
                      <StatusIndicator
                        status={node.status === 'connected' ? 'connected' : 'idle'}
                      />
                      {node.transportLabel ? (
                        <span className="text-[11.5px] text-muted-foreground">
                          {node.transportLabel}
                        </span>
                      ) : null}
                    </div>
                    {node.endpointAddress ? (
                      <div className="mt-0.5 truncate font-mono text-[12px] leading-5 text-muted-foreground">
                        {node.endpointAddress}
                      </div>
                    ) : null}
                  </div>
                </div>

                {isActiveNode ? (
                  <StatusMicroBadge tone="primary">
                    {t('sections.devices.currentUseBadge')}
                  </StatusMicroBadge>
                ) : null}
              </div>
            );
          })}

          {/* 已保存的直连远端电脑列表 */}
          {directProfiles.map((profile) => {
            const supported = supportsTransport(capabilities, profile.transport);
            const isConnectedHere =
              connection.status === 'connected' &&
              connection.endpointAddress === (profile.address || profile.sshTarget);
            const transportLabel = t(`sections.devices.transports.${profile.transport}`, {
              defaultValue: TRANSPORT_LABEL[profile.transport],
            });

            return (
              <div
                key={profile.id}
                data-slot="settings-device-profile-row"
                className={cn(
                  '-mx-3 flex min-h-[64px] items-center justify-between gap-4 rounded-lg px-3 py-2.5 tx-fast hover:bg-accent/40',
                  !supported && 'opacity-55',
                )}
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <span
                    aria-hidden="true"
                    className={cn(
                      'flex size-8 shrink-0 items-center justify-center rounded-lg border',
                      isConnectedHere
                        ? 'border-primary/25 bg-primary/10 text-primary'
                        : 'border-border/75 bg-muted/45 text-muted-foreground',
                    )}
                  >
                    <Server className="size-4" strokeWidth={1.75} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-[14px] font-medium leading-5 text-foreground">
                        {profile.name}
                      </span>
                      <StatusIndicator status={isConnectedHere ? 'connected' : 'idle'} />
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {transportLabel}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[12px] leading-5 text-muted-foreground">
                      {profile.address || `${profile.sshTarget} → ${profile.remoteSocketPath}`}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {isConnectedHere ? (
                    <StatusMicroBadge tone="primary">
                      {t('sections.devices.currentUseBadge')}
                    </StatusMicroBadge>
                  ) : (
                    <AsyncActionButton
                      variant="outline"
                      size="sm"
                      disabled={!supported}
                      title={
                        supported
                          ? profile.transport === 'ssh_tunnel'
                            ? t('sections.devices.connectSshTitle')
                            : t('sections.devices.loadTokenConnectTitle')
                          : t('sections.devices.webUnsupportedTitle')
                      }
                      onClick={() => handleQuickConnectProfile(profile)}
                      className="h-7 px-2.5 text-[12px]"
                    >
                      {supported
                        ? profile.transport === 'ssh_tunnel'
                          ? t('sections.devices.connectButton')
                          : t('sections.devices.loadAndConnectButton')
                        : t('sections.devices.desktopOnlyButton')}
                    </AsyncActionButton>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => void handleDeleteProfile(profile.id)}
                    aria-label={t('sections.devices.deleteProfileAriaLabel', { name: profile.name })}
                    title={t('sections.devices.deleteProfileTitle')}
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="size-3.5" strokeWidth={1.75} />
                  </Button>
                </div>
              </div>
            );
          })}

          {/* 纯网页端且尚未配置任何电脑时的极简空态提示 */}
          {totalComputerCount === 0 && !addFormOpen ? (
            <div className="flex items-center justify-between gap-3 py-3 text-[13px] text-muted-foreground">
              <span>{t('sections.devices.emptyHint')}</span>
            </div>
          ) : null}
        </div>

        {remoteActionError ? (
          <div
            role="alert"
            data-slot="settings-remote-action-error"
            className="space-y-1.5 border-l-2 border-destructive/60 py-1.5 pl-3.5 text-[12.5px] text-foreground"
          >
            <div className="font-medium text-destructive">{t('sections.devices.actionErrorTitle')}</div>
            <details className="text-[11.5px] text-muted-foreground">
              <summary className="cursor-pointer select-none hover:text-foreground">
                {t('sections.devices.viewDetails')}
              </summary>
              <pre className="mt-1.5 max-h-20 select-all overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-background/80 p-2 font-mono text-[11px]">
                <ErrorMessage error={remoteActionError} />
              </pre>
            </details>
          </div>
        ) : null}

        {/* 可折叠新增远端设备内联面板（支持 Esc 优先收起） */}
        {addFormOpen ? (
          <SettingsGroupCard
            rowId="settings-row-add-device"
            focused={focusRowId === 'settings-row-add-device'}
            dataSlot="settings-add-device-card"
            title={
              <span className="inline-flex items-center gap-2">
                <Globe className="size-4 text-primary" strokeWidth={1.75} />
                <span>{t('sections.devices.addFormCardTitle')}</span>
              </span>
            }
          >
            <div
              data-slot="settings-add-device-form-container"
              data-settings-inner-escape="true"
              className="border-l border-border/75 py-1 pl-4"
            >
              <RemoteNodeForms
                availableTabs={availableTabs}
                transport={transport}
                onTransportChange={(tab) => {
                  setTransport(tab);
                  setFormError(null);
                }}
                values={formValues}
                onFieldChange={handleFieldChange}
                formError={formError}
                onReset={resetRemoteForm}
                onSaveOnly={handleSaveOnly}
                onConnectSubmit={handleConnectSubmit}
              />
            </div>
          </SettingsGroupCard>
        ) : (
          <div
            data-slot="settings-add-device-card"
            data-settings-row-id="settings-row-add-device"
            className="hidden"
            aria-hidden="true"
          />
        )}
      </section>

      <SettingsSectionDivider />

      {/* 2. 极简无解释 VerdorHub 远端中继接入 */}
      <SettingsGroupCard
        rowId="settings-row-verdorhub"
        focused={focusRowId === 'settings-row-verdorhub'}
        dataSlot="settings-verdorhub-card"
        title={
          <span className="inline-flex items-center gap-2">
            <Radio className="size-4 text-primary" strokeWidth={1.75} />
            <span>VerdorHub</span>
          </span>
        }
        headerRight={
          <AsyncActionButton
            variant="outline"
            size="sm"
            loading={refreshingHub}
            loadingText={t('sections.devices.refreshing')}
            data-slot="settings-refresh-hub-btn"
            onClick={handleRefreshHubStatus}
          >
            <RefreshCw className="size-3.5" strokeWidth={1.75} />
            <span>{t('sections.devices.refresh')}</span>
          </AsyncActionButton>
        }
      >
        <div className="pt-1">
          <HubAccountCard
            refreshSignal={hubRefreshSignal}
            onConnected={() => pushToast(t('sections.devices.toasts.connectedViaHub'))}
          />
        </div>
      </SettingsGroupCard>
    </div>
  );
};
DevicesConnectionSection.displayName = 'DevicesConnectionSection';
