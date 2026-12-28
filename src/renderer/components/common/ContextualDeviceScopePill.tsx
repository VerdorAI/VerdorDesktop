/**
 * `[Renderer]` 跨工作台复用的双模式上下文设备范围/目标胶囊与无头弹出菜单（`design/0085`、`design/0057`、`design/0045`）。
 *
 * @remarks
 * - 提取至 `components/common` 供设置中心、市场与四大聚合画布（项目/产物/自动化/用量）共同复用，
 *   严格遵守 `spec/0018 §3` 零跨 Feature 导入红线；
 * - 支持显式双模式：
 *   1. `mode="scope"`（项目/产物/自动化/用量全屏画布）：首项呈现「全部设备」（叠色点 + 在线数），
 *      与 `useConnectionStore.viewScope` 双向同步，切换仅改变视角绝不断开任何设备；
 *   2. `mode="target"`（设置「设置对象」分水岭与市场顶栏，默认模式向后兼容）：仅列出具体单台已连设备
 *      （绝不展示「全部设备」），受控 `value` / `onChange` 切换仅改变当前操作对象，绝不干扰多活连接池。
 */

import * as React from 'react';
import { Check, ChevronDown, Plus } from 'lucide-react';
import {
  OFFLINE_LOCAL_NODE_SENTINEL,
  type DeviceActiveLinkKind,
  type DeviceColorId,
  type DeviceRecord,
} from '@shared/types/index';
import {
  DEFAULT_LOCAL_DEVICE_COLOR,
  resolveDeviceColorTone,
} from '@/components/ui/device-color-registry';
import { PopoverActionRow, PopoverSectionLabel } from '@/components/ui/headless-popover';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities } from '@/platform/runtime';
import {
  resolvePreferredTargetNodeId,
  useConnectionStore,
} from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出类型、纯辅助函数与组件契约
// ==============================

/** 上下文设备胶囊交互模式：`'scope'`（全局视角含「全部设备」）或 `'target'`（仅单台已连目标设备）。 */
export type ContextualDeviceScopePillMode = 'scope' | 'target';

/** {@link ContextualDeviceScopePill} 组件属性。 */
export interface ContextualDeviceScopePillProps {
  /** 交互模式，默认 `'target'` 以保持既有设置与市场调用点 100% 向后兼容。 */
  readonly mode?: ContextualDeviceScopePillMode;
  /** `mode="target"` 下的受控当前目标设备 ID。 */
  readonly value?: string | null;
  /** `mode="target"` 下切换单机操作目标时的回调（绝不断开其他设备）。 */
  readonly onChange?: (nodeId: string) => void;
  /** `mode="scope"` 下切换范围（`'all'` 或具体 `deviceId`）时的可选回调。 */
  readonly onScopeChange?: (nextScope: 'all' | string) => void;
  /** 可选紧凑模式（用于窄屏移动端头部）。 */
  readonly compact?: boolean;
  /** 可选弹出菜单标题；未传时按 `mode` 自动选取自然语言默认标题。 */
  readonly popoverTitle?: string;
  /** 可选切换成功 Toast 动词前缀。 */
  readonly switchToastPrefix?: string;
  /** 点击「管理或添加设备…」时的回调（缺省打开设置大卡片的「设备与连接」页）。 */
  readonly onManageDevices?: () => void;
  /** 弹出态变更回调（供外层弹窗或画布挂载单层 Escape 退栈钩子）。 */
  readonly onOpenChange?: (open: boolean) => void;
  /** 可选受控关闭信号注册器：组件内部同步把关闭回调交给宿主。 */
  readonly dismissRef?: React.MutableRefObject<(() => void) | null>;
  /** 可选额外样式类名。 */
  readonly className?: string;
}

/**
 * 将底层物理链路分类映射为符合 `spec/0007` L0–L2 规范的自然语言标签。
 */
export function formatDeviceActiveLinkLabel(
  linkKind: DeviceActiveLinkKind | undefined,
  t: (key: string) => string,
): string {
  switch (linkKind) {
    case 'local_uds':
      return t('deviceScope.linkLocal');
    case 'lan':
      return t('deviceScope.linkLan');
    case 'tailscale':
      return t('deviceScope.linkTailscale');
    case 'custom_direct':
      return t('deviceScope.linkDirect');
    case 'ssh_tunnel':
      return t('deviceScope.linkSsh');
    case 'connect_https':
      return t('deviceScope.linkHttps');
    case 'hub_zk_relay':
      return t('deviceScope.linkRelay');
    default:
      return t('deviceScope.linkDisconnected');
  }
}

interface PillDeviceItem {
  readonly deviceId: string;
  readonly displayName: string;
  readonly isLocal: boolean;
  readonly colorToken: DeviceColorId;
  readonly activeLinkKind: DeviceActiveLinkKind;
  readonly latencyMs: number | null;
  readonly reconnecting: boolean;
}

function resolveDeviceDisplayName(
  device: Pick<DeviceRecord, 'alias' | 'hostname' | 'isLocal' | 'deviceId'>,
  t: (key: string) => string,
): string {
  const alias = device.alias?.trim();
  if (alias) return alias;
  const host = device.hostname?.trim();
  if (host) return host;
  return device.isLocal ? t('deviceScope.localDevice') : device.deviceId || t('deviceScope.remoteDevice');
}

// ==============================
// 导出双模式上下文设备胶囊组件
// ==============================

/**
 * `[Renderer]` 顶栏与设置分水岭复用的双模式上下文设备胶囊（`mode="scope"` / `mode="target"`）。
 */
export const ContextualDeviceScopePill: React.FC<ContextualDeviceScopePillProps> = ({
  mode = 'target',
  value,
  onChange,
  onScopeChange,
  compact = false,
  popoverTitle,
  switchToastPrefix,
  onManageDevices,
  onOpenChange,
  dismissRef,
  className,
}) => {
  const { t } = useAppTranslation('common');
  const { t: tSettings } = useAppTranslation('settings');
  const isElectronRuntime = getPlatformCapabilities().runtime === 'electron';
  const devices = useConnectionStore((s) => s.devices);
  const devicesById = useConnectionStore((s) => s.devicesById);
  const localDeviceId = useConnectionStore((s) => s.localDeviceId);
  const viewScope = useConnectionStore((s) => s.viewScope);
  const setViewScope = useConnectionStore((s) => s.setViewScope);
  const focusedNodeId = useConnectionStore((s) => s.focusedNodeId);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const connection = useConnectionStore((s) => s.connection);
  const nodes = useConnectionStore((s) => s.nodes);
  const profiles = useConnectionStore((s) => s.profiles);

  const openSettingsModal = useUiStore((s) => s.openSettingsModal);
  const setPopoverOpen = useUiStore((s) => s.setPopoverOpen);
  const pushToast = useUiStore((s) => s.pushToast);

  const [open, setOpen] = React.useState(false);
  const [uncontrolledTargetId, setUncontrolledTargetId] = React.useState<string | null>(null);
  const popoverTrackedRef = React.useRef(false);

  const effectivePopoverTitle =
    popoverTitle ??
    (mode === 'scope'
      ? t('deviceScope.scopePopoverTitle')
      : t('deviceScope.targetPopoverTitle'));
  const effectiveSwitchToastPrefix = switchToastPrefix ?? t('deviceScope.defaultSwitchToastPrefix');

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

  // 归一化当前已连设备清单；在旧版单节点态/精简单测中从 connection 优雅合成单条记录
  // target 模式在 Electron 运行时若暂无已连本机设备，自动补入常驻离线本机哨兵（design/0089 §1）
  const connectedItems = React.useMemo<readonly PillDeviceItem[]>(() => {
    const baseItems: PillDeviceItem[] = [];
    if (devices.length > 0) {
      for (const device of devices) {
        if (device.status !== 'connected') continue;
        baseItems.push({
          deviceId: device.deviceId,
          displayName: resolveDeviceDisplayName(device, t),
          isLocal: device.isLocal,
          colorToken: device.colorToken,
          activeLinkKind: device.activeLinkKind,
          latencyMs: device.latencyMs,
          reconnecting: device.reconnecting,
        });
      }
    } else if (connection.status === 'connected') {
      const nodeId = focusedNodeId || activeNodeId || 'local-daemon';
      const activeNode = nodes.find((n) => n.nodeId === nodeId);
      const matchedProfile = profiles.find(
        (p) => p.id === nodeId || (activeNode && p.name === activeNode.label),
      );
      const isLocal = connection.mode === 'persistent' || connection.mode === 'ephemeral';
      const displayName = isLocal
        ? connection.handshake?.hostname?.trim() || activeNode?.label || t('deviceScope.localDevice')
        : matchedProfile?.name ||
          activeNode?.label ||
          connection.handshake?.hostname?.trim() ||
          t('deviceScope.remoteDevice');
      const fallbackLink: DeviceActiveLinkKind = isLocal
        ? 'local_uds'
        : matchedProfile?.transport === 'ssh_tunnel'
          ? 'ssh_tunnel'
          : matchedProfile?.transport === 'connect_https'
            ? 'connect_https'
            : matchedProfile?.transport === 'direct_tcp'
              ? 'custom_direct'
              : 'hub_zk_relay';
      baseItems.push({
        deviceId: nodeId,
        displayName,
        isLocal,
        colorToken: isLocal ? DEFAULT_LOCAL_DEVICE_COLOR : 'lapis',
        activeLinkKind: fallbackLink,
        latencyMs: connection.latencyMs ?? null,
        reconnecting: Boolean(connection.reconnecting),
      });
    }

    if (
      mode === 'target' &&
      isElectronRuntime &&
      !baseItems.some((item) => item.isLocal)
    ) {
      baseItems.unshift({
        deviceId: OFFLINE_LOCAL_NODE_SENTINEL,
        displayName: tSettings('sections.proxy.offlineLocalLabel'),
        isLocal: true,
        colorToken: DEFAULT_LOCAL_DEVICE_COLOR,
        activeLinkKind: 'local_uds',
        latencyMs: null,
        reconnecting: false,
      });
    }

    return baseItems;
  }, [
    activeNodeId,
    connection,
    devices,
    focusedNodeId,
    isElectronRuntime,
    mode,
    nodes,
    profiles,
    t,
    tSettings,
  ]);

  const preferredTargetId = React.useMemo(
    () =>
      resolvePreferredTargetNodeId({
        devices,
        devicesById,
        localDeviceId,
        viewScope,
        focusedNodeId,
        activeNodeId,
        connection,
        nodes,
      }),
    [activeNodeId, connection, devices, devicesById, focusedNodeId, localDeviceId, nodes, viewScope],
  );

  // target 模式下解析当前选中的单台设备 ID
  const resolvedTargetId = React.useMemo<string | null>(() => {
    if (value !== undefined) {
      const cleanVal = value?.trim() || null;
      if (cleanVal && connectedItems.some((item) => item.deviceId === cleanVal)) {
        return cleanVal;
      }
      if (cleanVal && devices.length === 0) {
        return cleanVal;
      }
    }
    if (
      uncontrolledTargetId &&
      connectedItems.some((item) => item.deviceId === uncontrolledTargetId)
    ) {
      return uncontrolledTargetId;
    }
    if (preferredTargetId && connectedItems.some((item) => item.deviceId === preferredTargetId)) {
      return preferredTargetId;
    }
    return connectedItems[0]?.deviceId ?? preferredTargetId ?? null;
  }, [connectedItems, devices.length, preferredTargetId, uncontrolledTargetId, value]);

  const isScopeAll = mode === 'scope' && (viewScope === 'all' || !viewScope);
  const selectedItem = React.useMemo<PillDeviceItem | null>(() => {
    if (isScopeAll) return null;
    const lookupId = mode === 'scope' ? viewScope : resolvedTargetId;
    if (!lookupId) return null;
    return connectedItems.find((item) => item.deviceId === lookupId) ?? null;
  }, [connectedItems, isScopeAll, mode, resolvedTargetId, viewScope]);

  const stackedDots = React.useMemo(() => {
    const slice = connectedItems.slice(0, 3);
    if (slice.length === 0) return [];
    return slice.map((item) => ({
      id: item.deviceId,
      color: resolveDeviceColorTone(item.colorToken).dotColor,
    }));
  }, [connectedItems]);

  const triggerPresentation = React.useMemo(() => {
    if (isScopeAll) {
      const label = t('deviceScope.allDevices');
      const roleLabel =
        connectedItems.length > 0
          ? t('deviceScope.allDevicesSummary', { count: connectedItems.length })
          : '';
      return {
        label,
        roleLabel,
        dotColor: null as string | null,
      };
    }

    if (selectedItem) {
      return {
        label: selectedItem.displayName,
        roleLabel: formatDeviceActiveLinkLabel(selectedItem.activeLinkKind, t),
        dotColor: resolveDeviceColorTone(selectedItem.colorToken).dotColor,
      };
    }

    return {
      label: t('deviceScope.disconnected'),
      roleLabel: '',
      dotColor: null as string | null,
    };
  }, [connectedItems.length, isScopeAll, selectedItem, t]);

  const handleSelectScopeAll = React.useCallback(() => {
    setViewScope('all');
    onScopeChange?.('all');
    updateOpen(false);
  }, [onScopeChange, setViewScope, updateOpen]);

  const handleSelectDevice = React.useCallback(
    (item: PillDeviceItem) => {
      if (mode === 'scope') {
        setViewScope(item.deviceId);
        onScopeChange?.(item.deviceId);
        updateOpen(false);
        return;
      }

      const prevTargetId = resolvedTargetId;
      if (value === undefined) {
        setUncontrolledTargetId(item.deviceId);
      }
      onChange?.(item.deviceId);
      updateOpen(false);
      if (prevTargetId && prevTargetId !== item.deviceId) {
        pushToast(
          item.isLocal
            ? t('deviceScope.switchedLocalToast', { prefix: effectiveSwitchToastPrefix })
            : t('deviceScope.switchedRemoteToast', {
                prefix: effectiveSwitchToastPrefix,
                name: item.displayName,
              }),
        );
      }
    },
    [
      effectiveSwitchToastPrefix,
      mode,
      onChange,
      onScopeChange,
      pushToast,
      resolvedTargetId,
      setViewScope,
      t,
      updateOpen,
      value,
    ],
  );

  return (
    <Popover open={open} onOpenChange={updateOpen}>
      <PopoverTrigger
        data-slot="settings-device-scope-pill"
        data-mode={mode}
        aria-label={t('deviceScope.triggerAria', {
          label: triggerPresentation.label,
          roleSuffix: triggerPresentation.roleLabel
            ? t('deviceScope.triggerRoleSuffix', { role: triggerPresentation.roleLabel })
            : '',
        })}
        className={cn(
          'inline-flex h-8 max-w-[230px] items-center gap-2 rounded-md border border-border bg-card px-2.5 text-[12.5px] font-medium text-foreground shadow-2xs tx-fast cursor-pointer',
          'hover:border-emphasis/40 hover:bg-card',
          open && 'border-emphasis/55 bg-card',
          compact && 'h-7 max-w-[165px] px-2 text-[11.5px]',
          className,
        )}
      >
        {isScopeAll && stackedDots.length > 0 ? (
          <span
            aria-hidden="true"
            data-slot="device-scope-stacked-dots"
            className="inline-flex shrink-0 items-center -space-x-1"
          >
            {stackedDots.map((dot) => (
              <span
                key={dot.id}
                className="size-2 rounded-full ring-1 ring-card"
                style={{ backgroundColor: dot.color }}
              />
            ))}
          </span>
        ) : (
          <span
            aria-hidden="true"
            className={cn(
              'size-2 shrink-0 rounded-full',
              !triggerPresentation.dotColor && 'bg-muted-foreground/55',
            )}
            style={
              triggerPresentation.dotColor
                ? { backgroundColor: triggerPresentation.dotColor }
                : undefined
            }
          />
        )}

        <span className="min-w-0 truncate">
          {triggerPresentation.label}
          {!compact && triggerPresentation.roleLabel ? (
            <span className="font-normal text-muted-foreground">
              {' '}
              · {triggerPresentation.roleLabel}
            </span>
          ) : null}
        </span>

        <ChevronDown
          aria-hidden="true"
          className={cn(
            'size-3 shrink-0 text-muted-foreground transition-transform duration-150',
            open && 'rotate-180 text-foreground',
          )}
          strokeWidth={1.75}
        />
      </PopoverTrigger>

      <PopoverContent
        align="end"
        sideOffset={6}
        data-slot="settings-device-scope-popover"
        data-mode={mode}
        className="w-[272px] p-1.5 select-none"
      >
        <PopoverSectionLabel title={effectivePopoverTitle} />

        <div className="mt-0.5 flex flex-col gap-0.5">
          {mode === 'scope' ? (
            <button
              type="button"
              data-slot="device-scope-option-all"
              onClick={handleSelectScopeAll}
              className={cn(
                'flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left tx-fast cursor-pointer',
                isScopeAll ? 'bg-emphasis/10 text-foreground' : 'hover:bg-accent/70',
              )}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="inline-flex size-6 shrink-0 items-center justify-center rounded-md bg-muted/75"
                >
                  {stackedDots.length > 0 ? (
                    <span className="inline-flex items-center -space-x-1">
                      {stackedDots.map((dot) => (
                        <span
                          key={dot.id}
                          className="size-2 rounded-full ring-1 ring-card"
                          style={{ backgroundColor: dot.color }}
                        />
                      ))}
                    </span>
                  ) : (
                    <span className="size-2 rounded-full bg-primary" />
                  )}
                </span>
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5 text-[12.5px] font-medium text-foreground">
                    <span className="truncate">{t('deviceScope.allDevices')}</span>
                    <span className="shrink-0 font-normal text-[11px] text-muted-foreground tabular-nums">
                      {t('deviceScope.allDevicesSummary', { count: connectedItems.length })}
                    </span>
                  </span>
                  <span className="block truncate text-[11px] text-muted-foreground">
                    {t('deviceScope.allDevicesSubtitle')}
                  </span>
                </span>
              </span>
              {isScopeAll ? (
                <Check
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-emphasis"
                  strokeWidth={2}
                />
              ) : null}
            </button>
          ) : null}

          {connectedItems.map((item) => {
            const isSelected =
              mode === 'scope' ? viewScope === item.deviceId : resolvedTargetId === item.deviceId;
            const tone = resolveDeviceColorTone(item.colorToken);
            const linkLabel = formatDeviceActiveLinkLabel(item.activeLinkKind, t);
            const latencySuffix =
              !item.isLocal && typeof item.latencyMs === 'number'
                ? ` · ${Math.round(item.latencyMs)} ms`
                : '';

            return (
              <button
                key={item.deviceId}
                type="button"
                data-slot={
                  mode === 'scope'
                    ? `device-scope-option-${item.deviceId}`
                    : `device-target-option-${item.deviceId}`
                }
                onClick={() => handleSelectDevice(item)}
                className={cn(
                  'flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left tx-fast cursor-pointer',
                  isSelected ? 'bg-emphasis/10 text-foreground' : 'hover:bg-accent/70',
                )}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <span
                    aria-hidden="true"
                    className="inline-flex size-6 shrink-0 items-center justify-center rounded-md"
                    style={{ backgroundColor: tone.softBg }}
                  >
                    <span
                      className="size-2.5 rounded-full"
                      style={{ backgroundColor: tone.dotColor }}
                    />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-[12.5px] font-medium text-foreground">
                      {item.displayName}
                    </span>
                    <span className="block truncate text-[11px] text-muted-foreground tabular-nums">
                      {linkLabel}
                      {latencySuffix}
                      {item.reconnecting ? ` · ${t('deviceScope.reconnectingTag')}` : ''}
                    </span>
                  </span>
                </span>
                {isSelected ? (
                  <Check
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-emphasis"
                    strokeWidth={2}
                  />
                ) : null}
              </button>
            );
          })}

          {connectedItems.length === 0 ? (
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
