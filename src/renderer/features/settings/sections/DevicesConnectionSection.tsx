/**
 * `[Renderer]` 设置悬浮大卡片「设备与连接」分组面板。
 *
 * @remarks
 * 按 {@link getPlatformCapabilities} 动态裁剪可用能力，并全量维护单调代次守卫
 * （`switchGenRef` / `actionGenRef`）以防止跨设备切换或组件卸载后的迟到异步回包污染状态
 * （遵循 `incidents/0008`）：
 * 1. `settings-row-local-launch-mode`：本机服务启动方式（仅当支持本机探测或启动时渲染，
 *    支持「随应用启动与退出」与「后台常驻运行」双卡及柔和「是否立即切换？」横幅）；
 * 2. `settings-row-device-nodes`：当前活跃设备摘要、本机服务连接卡与已保存远端设备清单；
 * 3. `settings-row-add-device`：可折叠「+ 添加远端设备」表单（纯 Web 自动隐藏 SSH 隧道仅留
 *    HTTPS 直连；展开时标记 `data-settings-inner-escape="true"` 协同单层 Esc 退栈）；
 * 4. `settings-row-verdorhub`：VerdorHub 账号与端到端加密中继状态卡片。
 */

import * as React from 'react';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import {
  Check,
  Globe,
  Laptop,
  Plus,
  Radio,
  RefreshCw,
  Server,
  Zap,
} from 'lucide-react';
import type { DesktopUpdaterSnapshot } from '@shared/contracts/desktop-api';
import type { LocalRuntimeLaunchMode, RemoteNodeProfile } from '@shared/types/index';
import { AsyncActionButton, StatusIndicator } from '@/components/common';
import { Button } from '@/components/ui/button';
import { StatusMicroBadge, StatusSpine } from '@/components/ui/status-badge';
import { HubAccountCard, LocalDaemonCard } from '@/features/connection';
import {
  buildProfileOnlyPayload,
  buildRemoteConnectionConfig,
  type DirectRemoteTab,
  type RemoteNodeFormValues,
} from '@/features/connection/remoteNodeConfig';
import { RemoteNodeForms } from '@/features/connection/RemoteNodeForms';
import { SavedProfilesSection } from '@/features/connection/SavedProfilesSection';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform';
import { supportsTransport } from '@/platform/capabilities';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { useSettingsInnerEscape } from '../SettingsModal';
import { LinkedServiceUpdatePanel } from '../components/LinkedServiceUpdatePanel';
import { SettingsGroupCard } from '../components/SettingRow';

// ==============================
// 导出属性契约与内部初始表单常量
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

const LAUNCH_MODE_OPTIONS: ReadonlyArray<{
  readonly value: LocalRuntimeLaunchMode;
  readonly title: string;
  readonly description: string;
}> = Object.freeze([
  {
    value: 'ephemeral',
    title: '随应用启动与退出',
    description: '打开 Verdor 时自动就绪，退出 Verdor 后随之退出，不占用后台资源',
  },
  {
    value: 'persistent',
    title: '后台常驻运行',
    description: '关闭窗口后继续在后台执行任务，重新打开即可接续进度',
  },
]);

// ==============================
// 导出设备与连接设置分区组件
// ==============================

/**
 * `[Renderer]` 设置大卡片「设备与连接」分组内容面板。
 */
export const DevicesConnectionSection: React.FC<DevicesConnectionSectionProps> = ({
  focusRowId,
}) => {
  const connection = useConnectionStore((s) => s.connection);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const profiles = useConnectionStore((s) => s.profiles);
  const connect = useConnectionStore((s) => s.connect);
  const hydrateConnectionState = useConnectionStore((s) => s.hydrateConnectionState);
  const loadProfiles = useConnectionStore((s) => s.loadProfiles);
  const saveProfile = useConnectionStore((s) => s.saveProfile);
  const deleteProfile = useConnectionStore((s) => s.deleteProfile);

  const localLaunchMode = useUiStore((s) => s.localLaunchMode);
  const setLocalLaunchMode = useUiStore((s) => s.setLocalLaunchMode);
  const pushToast = useUiStore((s) => s.pushToast);

  const capabilities = getPlatformCapabilities();
  const canUseLocalRuntime = capabilities.canProbeLocalDaemon || capabilities.canSpawnSidecar;
  const nodeKey = activeNodeId || connection.endpointAddress || 'default';
  const [updateSnapshot, setUpdateSnapshot] = React.useState<DesktopUpdaterSnapshot | null>(null);

  const client = React.useMemo(() => {
    try {
      return getVerdorClient();
    } catch {
      return null;
    }
  }, []);
  const updater = client?.updater;

  React.useEffect(() => {
    if (!updater) {
      return;
    }
    let mounted = true;
    void updater
      .getUpdateState()
      .then((snap) => {
        if (mounted) {
          setUpdateSnapshot(snap);
        }
      })
      .catch(() => {});
    const unsub = updater.onUpdateStateChanged((snap) => {
      if (mounted) {
        setUpdateSnapshot(snap);
      }
    });
    return () => {
      mounted = false;
      unsub();
    };
  }, [updater]);

  // 本机启动方式即时切换状态 + 单调代次守卫
  const [pendingSwitchMode, setPendingSwitchMode] =
    React.useState<LocalRuntimeLaunchMode | null>(null);
  const [switchingRuntime, setSwitchingRuntime] = React.useState(false);
  const [switchError, setSwitchError] = React.useState<string | null>(null);
  const switchGenRef = React.useRef(0);
  const switchWriteGenRef = React.useRef(0);

  // 节点切换 / 档案连接 / 中继刷新单调代次守卫与错误反馈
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

  // 搜索精准定位「添加远端设备」时自动展开表单，便于一步操作
  React.useEffect(() => {
    if (focusRowId === 'settings-row-add-device') {
      setAddFormOpen(true);
    }
  }, [focusRowId]);

  // 首次进入且尚未拉取档案时静默加载已保存设备档案
  React.useEffect(() => {
    let cancelled = false;
    void loadProfiles().catch(() => {
      if (cancelled) return;
    });
    return () => {
      cancelled = true;
    };
  }, [loadProfiles]);

  // 节点切换或组件卸载时作废在途异步回调（incidents/0008）
  React.useEffect(() => {
    setSwitchError(null);
    setRemoteActionError(null);
    return () => {
      switchGenRef.current += 1;
      actionGenRef.current += 1;
    };
  }, [nodeKey]);

  // 内联添加远端设备表单注册至 SettingsModal 单层 Escape 栈：按一次 Esc 优先收起表单（M6）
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

  const handleSelectLaunchMode = React.useCallback(
    (nextMode: LocalRuntimeLaunchMode) => {
      switchGenRef.current += 1;
      setLocalLaunchMode(nextMode);
      setSwitchError(null);
      if (
        canUseLocalRuntime &&
        (connection.mode === 'ephemeral' || connection.mode === 'persistent') &&
        connection.mode !== nextMode
      ) {
        setPendingSwitchMode(nextMode);
      } else {
        setPendingSwitchMode(null);
      }
    },
    [canUseLocalRuntime, connection.mode, setLocalLaunchMode],
  );

  const handleSwitchRuntimeNow = React.useCallback(async () => {
    if (!pendingSwitchMode || switchingRuntime) return;
    const targetMode = pendingSwitchMode;
    const gen = ++switchGenRef.current;
    const writeGen = ++switchWriteGenRef.current;
    setSwitchingRuntime(true);
    setSwitchError(null);
    try {
      const next = await connect(
        targetMode === 'persistent'
          ? { mode: 'persistent', autoStart: true }
          : { mode: 'ephemeral' },
      );
      if (gen !== switchGenRef.current) return;
      if (next.status === 'connected' && !next.error) {
        setPendingSwitchMode(null);
        pushToast(
          targetMode === 'persistent'
            ? '已切换为后台常驻运行'
            : '已切换为随应用启动与退出',
        );
      } else if (next.error) {
        setSwitchError(next.error);
      }
    } catch (err) {
      if (gen !== switchGenRef.current) return;
      setSwitchError(err instanceof Error ? err.message : String(err));
    } finally {
      if (writeGen === switchWriteGenRef.current) {
        setSwitchingRuntime(false);
      }
    }
  }, [connect, pendingSwitchMode, pushToast, switchingRuntime]);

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
            pushToast(`已切换至远端设备「${profile.name}」`);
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
    [capabilities, connect, loadProfileIntoForm, pushToast],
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
      pushToast(`已保存远端设备「${built.profilePayload.name}」`);
    } catch (err) {
      if (actionGenRef.current !== gen) return;
      setFormError(err instanceof Error ? err.message : String(err));
    }
  }, [formValues, pushToast, resetRemoteForm, saveProfile, transport]);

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
        pushToast(`已连接至远端设备「${built.profilePayload.name}」`);
      } else if (next.error) {
        setFormError(next.error);
      }
    } catch (err) {
      if (actionGenRef.current !== gen) return;
      setFormError(err instanceof Error ? err.message : String(err));
    }
  }, [connect, formValues, pushToast, resetRemoteForm, saveProfile, transport]);

  const handleDeleteProfile = React.useCallback(
    async (profileId: string) => {
      const gen = ++actionGenRef.current;
      setRemoteActionError(null);
      try {
        await deleteProfile(profileId);
        if (actionGenRef.current !== gen) return;
        pushToast('已删除远端设备配置');
      } catch (err) {
        if (actionGenRef.current !== gen) return;
        setRemoteActionError(err instanceof Error ? err.message : String(err));
      }
    },
    [deleteProfile, pushToast],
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
        pushToast('已刷新设备与 VerdorHub 账号状态');
      }
    } catch (err) {
      if (actionGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) return;
      setRemoteActionError(err instanceof Error ? err.message : String(err));
    } finally {
      if (actionGenRef.current === gen && activeNodeKeyRef.current === expectedNodeKey) {
        setRefreshingHub(false);
      }
    }
  }, [hydrateConnectionState, pushToast]);

  const currentDeviceName =
    connection.handshake?.hostname ||
    (connection.mode === 'persistent' || connection.mode === 'ephemeral'
      ? '本机设备'
      : connection.endpointAddress || '尚未连接设备');

  return (
    <div data-slot="settings-section-devices" className="space-y-4">
      {/* 1. 本机服务启动方式（严格按能力裁剪：仅桌面端渲染） */}
      {canUseLocalRuntime ? (
        <SettingsGroupCard
          rowId="settings-row-local-launch-mode"
          focused={focusRowId === 'settings-row-local-launch-mode'}
          dataSlot="settings-launch-mode"
          title={
            <span className="inline-flex items-center gap-2">
              <Zap className="size-4 text-primary" strokeWidth={1.75} />
              <span>本机服务启动方式</span>
            </span>
          }
          description="决定桌面端打开与关闭时如何管理本机服务进程，随时可无损切换。"
        >
          <div className="space-y-3 p-4">
            <div className="grid gap-2.5 sm:grid-cols-2" role="radiogroup" aria-label="本机服务启动方式">
              {LAUNCH_MODE_OPTIONS.map((opt) => {
                const active = localLaunchMode === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    data-slot={`settings-launch-mode-${opt.value}`}
                    onClick={() => handleSelectLaunchMode(opt.value)}
                    className={cn(
                      'relative flex flex-col items-start gap-1.5 rounded-lg border p-3.5 pl-4 text-left tx-fast cursor-pointer',
                      active
                        ? 'border-primary/45 bg-primary/8'
                        : 'border-border bg-background/60 hover:border-input hover:bg-muted/40',
                    )}
                  >
                    <StatusSpine tone={active ? 'primary' : 'none'} />
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="text-[13.5px] font-medium text-foreground">
                        {opt.title}
                      </span>
                      <span
                        className={cn(
                          'flex size-4 items-center justify-center rounded-full border',
                          active
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-input bg-card',
                        )}
                      >
                        {active ? <Check className="size-2.5" strokeWidth={2.5} /> : null}
                      </span>
                    </div>
                    <span className="text-[12px] leading-relaxed text-muted-foreground">
                      {opt.description}
                    </span>
                  </button>
                );
              })}
            </div>

            {pendingSwitchMode ? (
              <div
                data-slot="settings-launch-mode-banner"
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/30 bg-primary/8 px-3.5 py-2.5 text-[12.5px]"
              >
                <span className="min-w-0 flex-1 text-foreground">
                  已保存为「
                  {pendingSwitchMode === 'persistent' ? '后台常驻运行' : '随应用启动与退出'}
                  」，下次打开自动生效。当前仍连接着
                  {connection.mode === 'persistent' ? '后台常驻服务' : '随应用启动服务'}
                  ，是否立即切换？
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={switchingRuntime}
                    onClick={() => {
                      switchGenRef.current += 1;
                      setPendingSwitchMode(null);
                      setSwitchError(null);
                    }}
                  >
                    稍后
                  </Button>
                  <AsyncActionButton
                    variant="default"
                    size="sm"
                    data-slot="settings-switch-runtime-btn"
                    loading={switchingRuntime}
                    loadingText="切换中…"
                    onClick={handleSwitchRuntimeNow}
                  >
                    <RefreshCw className="size-3.5" strokeWidth={1.75} />
                    <span>立即切换</span>
                  </AsyncActionButton>
                </div>
              </div>
            ) : null}

            {switchError ? (
              <div
                role="alert"
                data-slot="settings-launch-mode-error"
                className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2.5 text-[12.5px] text-foreground"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-destructive">暂时无法切换本机启动方式</span>
                  {pendingSwitchMode ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={switchingRuntime}
                      onClick={() => void handleSwitchRuntimeNow()}
                      className="h-7 px-2.5 text-[12px]"
                    >
                      重试切换
                    </Button>
                  ) : null}
                </div>
                <details className="text-[11.5px] text-muted-foreground">
                  <summary className="cursor-pointer select-none hover:text-foreground">
                    查看详情
                  </summary>
                  <pre className="mt-1.5 max-h-24 select-all overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-background/80 p-2 font-mono text-[11px]">
                    <ErrorMessage error={switchError} />
                  </pre>
                </details>
              </div>
            ) : null}
          </div>
        </SettingsGroupCard>
      ) : null}

      {/* 2. 重绘执行设备板块：活跃设备焦点卡 + 本机与远端设备名册 */}
      <section
        data-slot="settings-device-nodes-card"
        data-settings-row-id="settings-row-device-nodes"
        className={cn(
          'space-y-3 select-none',
          focusRowId === 'settings-row-device-nodes' && 'settings-row-focus-pulse rounded-lg',
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
          <div className="flex items-center gap-2">
            <span className="text-[13.5px] font-semibold text-foreground">执行设备</span>
            <StatusMicroBadge tone={connection.status === 'connected' ? 'primary' : 'muted'}>
              {connection.status === 'connected'
                ? '已连接'
                : connection.status === 'connecting'
                  ? '连接中'
                  : '未连接'}
            </StatusMicroBadge>
            <StatusMicroBadge tone="muted" className="tabular">
              {directProfiles.length + (canUseLocalRuntime ? 1 : 0)} 台可用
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
            className="h-7 gap-1.5 px-2.5 text-[12px]"
          >
            <Plus className="size-3.5" strokeWidth={1.75} />
            <span>{addFormOpen ? '收起添加' : '添加远端设备'}</span>
          </Button>
        </div>

        {/* 活跃设备焦点卡 */}
        <div
          data-slot="settings-active-device-banner"
          className={cn(
            'relative flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card px-4 py-3.5 pl-4.5 shadow-2xs',
            connection.status === 'connected' ? 'border-primary/35' : 'border-border',
          )}
        >
          <StatusSpine tone={connection.status === 'connected' ? 'primary' : 'none'} />
          <div className="flex min-w-0 items-center gap-3">
            <span
              aria-hidden="true"
              className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-primary/25 bg-primary/10 text-primary"
            >
              {connection.mode === 'remote' ? (
                <Server className="size-4" strokeWidth={1.75} />
              ) : (
                <Laptop className="size-4" strokeWidth={1.75} />
              )}
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="truncate text-[13.5px] font-semibold text-foreground">
                  {currentDeviceName}
                </span>
                <StatusIndicator
                  status={
                    connection.status === 'connected'
                      ? 'connected'
                      : connection.status === 'connecting'
                        ? 'connecting'
                        : 'idle'
                  }
                />
                <StatusMicroBadge
                  tone={
                    connection.status === 'connected'
                      ? 'primary'
                      : connection.status === 'connecting'
                        ? 'amber'
                        : 'muted'
                  }
                >
                  {connection.status === 'connected'
                    ? '当前活跃'
                    : connection.status === 'connecting'
                      ? '连接中'
                      : '未连接'}
                </StatusMicroBadge>
                {connection.handshake?.daemonVersion ? (
                  <StatusMicroBadge tone="muted" className="font-mono tabular">
                    v{connection.handshake.daemonVersion.replace(/^v/i, '')}
                  </StatusMicroBadge>
                ) : null}
              </div>
              {connection.transportLabel ? (
                <div className="mt-0.5 truncate font-mono text-[11.5px] text-muted-foreground">
                  {connection.transportLabel}
                </div>
              ) : null}
            </div>
          </div>

          {connection.status === 'connected' && updater ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={Boolean(updateSnapshot?.checking)}
              data-slot="settings-devices-check-update-btn"
              onClick={() => void updater.checkForUpdates()}
              className="h-7 shrink-0 gap-1.5 px-2.5 text-[12px]"
            >
              <RefreshCw
                className={updateSnapshot?.checking ? 'size-3.5 animate-spin' : 'size-3.5'}
                strokeWidth={1.75}
              />
              <span>{updateSnapshot?.checking ? '检查中…' : '检查服务更新'}</span>
            </Button>
          ) : null}
        </div>

        {connection.status === 'connected' ? (
          <LinkedServiceUpdatePanel
            compact
            service={updateSnapshot?.service ?? null}
            updater={updater}
            checking={Boolean(updateSnapshot?.checking)}
          />
        ) : null}

        {/* 本机服务卡片（纯 Web 下 LocalDaemonCard 自动返回 null） */}
        {canUseLocalRuntime ? (
          <LocalDaemonCard
            capabilities={capabilities}
            onConnected={() => pushToast('已连接至本机设备')}
          />
        ) : null}

        {/* 已保存远端设备名册 */}
        <div className="space-y-2">
          <div className="flex items-center justify-between px-0.5 text-[11.5px] text-muted-foreground">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Server className="size-3.5" strokeWidth={1.75} />
              <span>远端设备（{directProfiles.length}）</span>
            </span>
          </div>

          {directProfiles.length === 0 ? (
            <button
              type="button"
              onClick={() => setAddFormOpen(true)}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-input bg-card/40 px-4 py-5 text-[12px] font-medium text-muted-foreground tx-fast cursor-pointer hover:border-primary/50 hover:bg-primary/6 hover:text-primary"
            >
              <Plus className="size-3.5" strokeWidth={1.85} />
              <span>添加远端设备</span>
            </button>
          ) : (
            <SavedProfilesSection
              profiles={directProfiles}
              capabilities={capabilities}
              connection={connection}
              onQuickConnect={handleQuickConnectProfile}
              onDelete={(id) => void handleDeleteProfile(id)}
            />
          )}
        </div>

        {remoteActionError ? (
          <div
            role="alert"
            data-slot="settings-remote-action-error"
            className="space-y-1.5 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2.5 text-[12.5px] text-foreground"
          >
            <div className="font-medium text-destructive">远端设备操作未完成</div>
            <details className="text-[11.5px] text-muted-foreground">
              <summary className="cursor-pointer select-none hover:text-foreground">
                查看详情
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
              <span className="inline-flex items-center gap-2 text-[13px]">
                <Globe className="size-3.5 text-primary" strokeWidth={1.75} />
                <span>新增远端设备</span>
              </span>
            }
          >
            <div
              data-slot="settings-add-device-form-container"
              data-settings-inner-escape="true"
              className="p-4"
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

      {/* 3. 极简无解释 VerdorHub */}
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
            loadingText="刷新中…"
            data-slot="settings-refresh-hub-btn"
            onClick={handleRefreshHubStatus}
          >
            <RefreshCw className="size-3.5" strokeWidth={1.75} />
            <span>刷新</span>
          </AsyncActionButton>
        }
      >
        <div className="p-4">
          <HubAccountCard
            refreshSignal={hubRefreshSignal}
            onConnected={() => pushToast('已通过 VerdorHub 连接远端设备')}
          />
        </div>
      </SettingsGroupCard>
    </div>
  );
};
DevicesConnectionSection.displayName = 'DevicesConnectionSection';
