/**
 * `[Renderer]` 跨工作台复用的上下文设备范围胶囊与快速切换弹出菜单（`design/0045` §2.3、`design/0037` §3.1）。
 *
 * @remarks
 * - 提取至 `components/common` 供设置大卡片与「市场」画布共同复用，严格遵守 `spec/0018 §3` 零跨 Feature 导入红线；
 * - 显式揭示当前正在配置或安装扩展的目标设备（本机或指定远端主机）；
 * - 切换目标设备时维护单调代次守卫 `switchGenRef`，防止快速连续点击导致迟到回包污染状态。
 */

import * as React from 'react';
import { Check, ChevronDown, Laptop, Loader2, Plus, Server } from 'lucide-react';
import type { RemoteNodeProfile } from '@shared/types/index';
import { PopoverActionRow, PopoverSectionLabel } from '@/components/ui/headless-popover';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { supportsTransport } from '@/platform/capabilities';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出属性契约与上下文设备胶囊组件
// ==============================

/** {@link ContextualDeviceScopePill} 组件属性。 */
export interface ContextualDeviceScopePillProps {
  /** 可选紧凑模式（用于窄屏移动端头部）。 */
  readonly compact?: boolean;
  /** 可选弹出菜单标题，默认「当前正在配置的设备」。 */
  readonly popoverTitle?: string;
  /** 可选切换成功 Toast 动词前缀，默认「已切换配置对象至」。 */
  readonly switchToastPrefix?: string;
  /** 点击「管理或添加设备…」或需要跳转设备管理时的回调（缺省打开设置大卡片的设备页）。 */
  readonly onManageDevices?: () => void;
  /** 弹出态变更回调（供外层弹窗或画布挂载单层 Escape 退栈钩子）。 */
  readonly onOpenChange?: (open: boolean) => void;
  /** 可选受控关闭信号注册器：组件内部同步把关闭回调交给宿主。 */
  readonly dismissRef?: React.MutableRefObject<(() => void) | null>;
  /** 可选额外样式类名。 */
  readonly className?: string;
}

/**
 * `[Renderer]` 顶栏上下文设备范围胶囊与快速切换弹出菜单。
 */
export const ContextualDeviceScopePill: React.FC<ContextualDeviceScopePillProps> = ({
  compact = false,
  popoverTitle,
  switchToastPrefix,
  onManageDevices,
  onOpenChange,
  dismissRef,
  className,
}) => {
  const { t } = useAppTranslation('common');
  const effectivePopoverTitle = popoverTitle ?? t('deviceScope.defaultPopoverTitle');
  const effectiveSwitchToastPrefix = switchToastPrefix ?? t('deviceScope.defaultSwitchToastPrefix');
  const connection = useConnectionStore((s) => s.connection);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const nodes = useConnectionStore((s) => s.nodes);
  const profiles = useConnectionStore((s) => s.profiles);
  const connect = useConnectionStore((s) => s.connect);
  const connectLocalByPreference = useConnectionStore((s) => s.connectLocalByPreference);

  const localLaunchMode = useUiStore((s) => s.localLaunchMode);
  const openSettingsModal = useUiStore((s) => s.openSettingsModal);
  const setPopoverOpen = useUiStore((s) => s.setPopoverOpen);
  const pushToast = useUiStore((s) => s.pushToast);

  const [open, setOpen] = React.useState(false);
  const [switchingKey, setSwitchingKey] = React.useState<string | null>(null);
  const switchGenRef = React.useRef(0);
  const popoverTrackedRef = React.useRef(false);

  const capabilities = getPlatformCapabilities();
  const canUseLocalRuntime = capabilities.canProbeLocalDaemon || capabilities.canSpawnSidecar;

  const updateOpen = React.useCallback(
    (nextOpen: boolean) => {
      setOpen(nextOpen);
      onOpenChange?.(nextOpen);
      if (nextOpen && !popoverTrackedRef.current) {
        popoverTrackedRef.current = true;
        setPopoverOpen(true);
      } else if (!nextOpen && popoverTrackedRef.current) {
        popoverTrackedRef.current = false;
        setPopoverOpen(false);
      }
    },
    [onOpenChange, setPopoverOpen],
  );

  React.useEffect(() => {
    if (!dismissRef) return;
    dismissRef.current = () => updateOpen(false);
    return () => {
      dismissRef.current = null;
    };
  }, [dismissRef, updateOpen]);

  React.useEffect(
    () => () => {
      if (popoverTrackedRef.current) {
        popoverTrackedRef.current = false;
        setPopoverOpen(false);
      }
    },
    [setPopoverOpen],
  );

  const navigateToDevices = React.useCallback(() => {
    updateOpen(false);
    if (onManageDevices) {
      onManageDevices();
    } else {
      openSettingsModal('devices');
    }
  }, [onManageDevices, openSettingsModal, updateOpen]);

  const supportedProfiles = React.useMemo(
    () =>
      profiles.filter(
        (profile) =>
          profile.transport !== 'hub_zk_relay' &&
          supportsTransport(capabilities, profile.transport),
      ),
    [capabilities, profiles],
  );

  const isLocalActive = connection.mode === 'ephemeral' || connection.mode === 'persistent';

  const activeDeviceInfo = React.useMemo(() => {
    const activeNode = activeNodeId
      ? nodes.find((node) => node.nodeId === activeNodeId)
      : undefined;
    const matchedProfile = activeNode
      ? profiles.find((p) => p.id === activeNode.nodeId || p.name === activeNode.label)
      : undefined;

    let label = t('deviceScope.disconnected');
    let roleLabel = '';
    const localHostname = connection.handshake?.hostname?.trim() || t('deviceScope.localDevice');

    if (connection.mode === 'persistent' || connection.mode === 'ephemeral') {
      label = localHostname;
      roleLabel = t('deviceScope.roleLocal');
    } else if (connection.mode === 'remote') {
      label =
        matchedProfile?.name ||
        activeNode?.label ||
        connection.handshake?.hostname ||
        t('deviceScope.remoteDevice');
      roleLabel = t('deviceScope.roleRemote');
    } else if (activeNode) {
      label = activeNode.label || t('deviceScope.localDevice');
      roleLabel =
        activeNode.mode === 'remote' ? t('deviceScope.roleRemote') : t('deviceScope.roleLocal');
    }

    const dotClass =
      connection.status === 'connected'
        ? 'bg-primary'
        : connection.status === 'connecting' || switchingKey !== null
          ? 'bg-[var(--verdor-amber)] dot-running'
          : connection.status === 'error'
            ? 'bg-destructive'
            : 'bg-muted-foreground/55';

    return {
      label,
      roleLabel,
      localHostname,
      matchedProfileId: matchedProfile?.id ?? null,
      dotClass,
    };
  }, [activeNodeId, connection, nodes, profiles, switchingKey, t]);

  const handleSelectLocal = React.useCallback(async () => {
    if (switchingKey !== null) return;
    if (isLocalActive && connection.status === 'connected') {
      updateOpen(false);
      return;
    }
    const gen = ++switchGenRef.current;
    setSwitchingKey('__local__');
    try {
      const next = await connectLocalByPreference(localLaunchMode);
      if (switchGenRef.current !== gen) return;
      if (next.status === 'connected' && !next.error) {
        updateOpen(false);
        pushToast(
          t('deviceScope.switchedLocalToast', { prefix: effectiveSwitchToastPrefix }),
        );
      } else {
        pushToast(t('deviceScope.connectLocalFailed'), 'error');
      }
    } catch {
      if (switchGenRef.current !== gen) return;
      pushToast(t('deviceScope.connectLocalFailed'), 'error');
    } finally {
      if (switchGenRef.current === gen) {
        setSwitchingKey(null);
      }
    }
  }, [
    connectLocalByPreference,
    connection.status,
    effectiveSwitchToastPrefix,
    isLocalActive,
    localLaunchMode,
    pushToast,
    switchingKey,
    t,
    updateOpen,
  ]);

  const handleSelectProfile = React.useCallback(
    async (profile: RemoteNodeProfile) => {
      if (switchingKey !== null) return;
      if (
        connection.mode === 'remote' &&
        connection.status === 'connected' &&
        (activeDeviceInfo.matchedProfileId === profile.id || activeNodeId === profile.id)
      ) {
        updateOpen(false);
        return;
      }

      if (profile.transport === 'ssh_tunnel' && profile.sshTarget && profile.remoteSocketPath) {
        const gen = ++switchGenRef.current;
        setSwitchingKey(profile.id);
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
          if (switchGenRef.current !== gen) return;
          if (next.status === 'connected' && !next.error) {
            updateOpen(false);
            pushToast(
              t('deviceScope.switchedRemoteToast', {
                prefix: effectiveSwitchToastPrefix,
                name: profile.name,
              }),
            );
          } else {
            pushToast(
              t('deviceScope.connectRemoteFailed', { name: profile.name }),
              'error',
            );
          }
        } catch {
          if (switchGenRef.current !== gen) return;
          pushToast(
            t('deviceScope.connectRemoteFailed', { name: profile.name }),
            'error',
          );
        } finally {
          if (switchGenRef.current === gen) {
            setSwitchingKey(null);
          }
        }
        return;
      }

      navigateToDevices();
      pushToast(t('deviceScope.finishConnectInDevices', { name: profile.name }));
    },
    [
      activeDeviceInfo.matchedProfileId,
      activeNodeId,
      connect,
      connection.mode,
      connection.status,
      effectiveSwitchToastPrefix,
      navigateToDevices,
      pushToast,
      switchingKey,
      t,
      updateOpen,
    ],
  );

  return (
    <Popover open={open} onOpenChange={updateOpen}>
      <PopoverTrigger
        data-slot="settings-device-scope-pill"
        aria-label={t('deviceScope.triggerAria', {
          label: activeDeviceInfo.label,
          roleSuffix: activeDeviceInfo.roleLabel
            ? t('deviceScope.triggerRoleSuffix', { role: activeDeviceInfo.roleLabel })
            : '',
        })}
        className={cn(
          'inline-flex h-8 max-w-[230px] items-center gap-2 rounded-md border border-border bg-card px-2.5 text-[12.5px] font-medium text-foreground shadow-2xs tx-fast cursor-pointer',
          'hover:border-primary/40 hover:bg-card',
          open && 'border-primary/55 bg-card',
          compact && 'h-7 max-w-[155px] px-2 text-[11.5px]',
          className,
        )}
      >
        <span
          aria-hidden="true"
          className={cn('size-1.5 shrink-0 rounded-full', activeDeviceInfo.dotClass)}
        />
        <span className="truncate">
          {activeDeviceInfo.label}
          {!compact && activeDeviceInfo.roleLabel ? (
            <span className="font-normal text-muted-foreground">
              {' '}
              · {activeDeviceInfo.roleLabel}
            </span>
          ) : null}
        </span>
        {switchingKey !== null ? (
          <Loader2
            aria-hidden="true"
            className="size-3 shrink-0 animate-spin text-muted-foreground"
            strokeWidth={1.75}
          />
        ) : (
          <ChevronDown
            aria-hidden="true"
            className={cn(
              'size-3 shrink-0 text-muted-foreground transition-transform duration-150',
              open && 'rotate-180 text-foreground',
            )}
            strokeWidth={1.75}
          />
        )}
      </PopoverTrigger>

      <PopoverContent
        align="end"
        sideOffset={6}
        data-slot="settings-device-scope-popover"
        className="w-[264px] p-1.5 select-none"
      >
        <PopoverSectionLabel title={effectivePopoverTitle} />

        <div className="mt-0.5 flex flex-col gap-0.5">
          {canUseLocalRuntime ? (
            <button
              type="button"
              data-slot="settings-device-scope-option-local"
              disabled={switchingKey !== null}
              onClick={() => void handleSelectLocal()}
              className={cn(
                'flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left tx-fast cursor-pointer disabled:cursor-not-allowed disabled:opacity-60',
                isLocalActive ? 'bg-primary/10 text-foreground' : 'hover:bg-accent/70',
              )}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className={cn(
                    'inline-flex size-6 shrink-0 items-center justify-center rounded-md',
                    isLocalActive
                      ? 'bg-primary/12 text-primary'
                      : 'bg-muted/75 text-muted-foreground',
                  )}
                >
                  <Laptop className="size-3.5" strokeWidth={1.75} />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[12.5px] font-medium text-foreground">
                    {isLocalActive ? activeDeviceInfo.localHostname : t('deviceScope.localDevice')}
                  </span>
                  <span className="block truncate text-[11px] text-muted-foreground">
                    {localLaunchMode === 'persistent'
                      ? t('deviceScope.localServicePersistent')
                      : t('deviceScope.localServiceEphemeral')}
                  </span>
                </span>
              </span>
              {switchingKey === '__local__' ? (
                <Loader2
                  aria-hidden="true"
                  className="size-3.5 shrink-0 animate-spin text-primary"
                  strokeWidth={1.75}
                />
              ) : isLocalActive ? (
                <Check
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-primary"
                  strokeWidth={2}
                />
              ) : null}
            </button>
          ) : null}

          {supportedProfiles.map((profile) => {
            const isSelected =
              connection.mode === 'remote' &&
              (activeDeviceInfo.matchedProfileId === profile.id || activeNodeId === profile.id);
            const isSwitching = switchingKey === profile.id;
            return (
              <button
                key={profile.id}
                type="button"
                data-slot={`settings-device-scope-option-${profile.id}`}
                disabled={switchingKey !== null}
                onClick={() => void handleSelectProfile(profile)}
                className={cn(
                  'flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left tx-fast cursor-pointer disabled:cursor-not-allowed disabled:opacity-60',
                  isSelected ? 'bg-primary/10 text-foreground' : 'hover:bg-accent/70',
                )}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <span
                    aria-hidden="true"
                    className={cn(
                      'inline-flex size-6 shrink-0 items-center justify-center rounded-md',
                      isSelected
                        ? 'bg-primary/12 text-primary'
                        : 'bg-muted/75 text-muted-foreground',
                    )}
                  >
                    <Server className="size-3.5" strokeWidth={1.75} />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-[12.5px] font-medium text-foreground">
                      {profile.name}
                    </span>
                    <span className="block truncate text-[11px] text-muted-foreground">
                      {formatTransportCaption(profile.transport, t)}
                    </span>
                  </span>
                </span>
                {isSwitching ? (
                  <Loader2
                    aria-hidden="true"
                    className="size-3.5 shrink-0 animate-spin text-primary"
                    strokeWidth={1.75}
                  />
                ) : isSelected ? (
                  <Check
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-primary"
                    strokeWidth={2}
                  />
                ) : null}
              </button>
            );
          })}

          {!canUseLocalRuntime && supportedProfiles.length === 0 ? (
            <div className="px-2.5 py-2 text-[12px] text-muted-foreground">
              {t('deviceScope.noOtherDevices')}
            </div>
          ) : null}
        </div>

        <div className="mt-1.5">
          <PopoverActionRow
            data-slot="settings-device-scope-manage"
            onClick={navigateToDevices}
            className="text-muted-foreground"
            icon={<Plus className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />}
          >
            {t('deviceScope.manageOrAdd')}
          </PopoverActionRow>
        </div>
      </PopoverContent>
    </Popover>
  );
};
ContextualDeviceScopePill.displayName = 'ContextualDeviceScopePill';

// ==============================
// 私有辅助函数
// ==============================

function formatTransportCaption(
  transport: RemoteNodeProfile['transport'],
  t: (key: string) => string,
): string {
  switch (transport) {
    case 'ssh_tunnel':
      return t('deviceScope.transportSsh');
    case 'connect_https':
    case 'direct_tcp':
      return t('deviceScope.transportHttps');
    case 'hub_zk_relay':
      return t('deviceScope.transportRelay');
    default:
      return t('deviceScope.remoteDevice');
  }
}
