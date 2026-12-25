/**
 * `[Renderer]` 设置「设备与连接」单台统一去重设备卡片（`design/0082`）。
 *
 * @remarks
 * - 遵守 `spec/0007` 规则 A：L0–L2 全部展示自然语言（`common:deviceScope.*`、`common:deviceColors.*`、
 *   `settings:sections.devices.*`），L3 技术诊断折叠区全部标签严格取自唯一豁免命名空间 `diagnostics:multiDevice.*`；
 * - 遵守 `spec/0008` 规则 C/D/H：8 档语义色板 100% 绑定 `resolveDeviceColorTone` CSS 变量，零硬编码 Hex、
 *   零 `transition-all`、零原生 `<select>`（复用 {@link SettingsSelect} 与无头 {@link Popover}）；
 * - 独立连接/断开开关仅作用于当前设备槽位，绝不断开或干扰多活连接池中的其他设备。
 */

import * as React from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Copy,
  Gauge,
  Laptop,
  Link2,
  Loader2,
  RefreshCw,
  Server,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import type {
  CreateDirectPairLinkResultDto,
  DeviceColorId,
  DeviceRecord,
  DeviceRoutePolicy,
  DirectCredentialSummaryDto,
  GetConfigSummaryResponse__Output,
} from '@shared/types/index';
import { formatDeviceActiveLinkLabel } from '@/components/common/ContextualDeviceScopePill';
import { Button } from '@/components/ui/button';
import {
  DEVICE_COLOR_TONES,
  resolveDeviceColorTone,
} from '@/components/ui/device-color-registry';
import { PopoverSectionLabel } from '@/components/ui/headless-popover';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { SettingsSwitch } from '../components/SettingRow';
import { SettingsSelect, type SettingsSelectOption } from '../components/SettingsSelect';
import { getSettingsScopedClient } from '../settingsTargetNode';

// ==============================
// 导出属性契约与单设备卡片组件
// ==============================

/** {@link DeviceCardItem} 组件输入属性。 */
export interface DeviceCardItemProps {
  /** 统一去重归并后的设备运行态记录。 */
  readonly device: DeviceRecord;
  /** 可选：操作失败时向父级上报错误文本。 */
  readonly onActionError?: (message: string | null) => void;
  /** 可选：是否默认展开详情面板（主要用于测试或深链定位）。 */
  readonly defaultExpanded?: boolean;
}

/**
 * `[Renderer]` 统一设备列表中的单台设备卡片（色板、行内别名、自然语言链路、独立连断、展开配置与 L3 诊断）。
 */
export const DeviceCardItem: React.FC<DeviceCardItemProps> = ({
  device,
  onActionError,
  defaultExpanded = false,
}) => {
  const { t } = useAppTranslation('settings');
  const { t: tCommon } = useAppTranslation('common');
  const { t: tDiag } = useAppTranslation('diagnostics');

  const connectDevice = useConnectionStore((s) => s.connectDevice);
  const disconnectDevice = useConnectionStore((s) => s.disconnectDevice);
  const updateDeviceMeta = useConnectionStore((s) => s.updateDeviceMeta);
  const probeDeviceRoutes = useConnectionStore((s) => s.probeDeviceRoutes);
  const pushToast = useUiStore((s) => s.pushToast);

  const [colorPopoverOpen, setColorPopoverOpen] = React.useState(false);
  const [expanded, setExpanded] = React.useState(defaultExpanded);
  const [diagOpen, setDiagOpen] = React.useState(false);
  const [aliasDraft, setAliasDraft] = React.useState(device.alias);
  const [togglingConnection, setTogglingConnection] = React.useState(false);
  const [probing, setProbing] = React.useState(false);
  const [savingMeta, setSavingMeta] = React.useState(false);

  // L3 诊断按需加载状态
  const [hostSummary, setHostSummary] = React.useState<GetConfigSummaryResponse__Output | null>(
    null,
  );
  const [savingHostSetting, setSavingHostSetting] = React.useState(false);
  const [credentials, setCredentials] = React.useState<readonly DirectCredentialSummaryDto[]>([]);
  const [credsLoading, setCredsLoading] = React.useState(false);
  const [revokingCredId, setRevokingCredId] = React.useState<string | null>(null);
  const [pairLink, setPairLink] = React.useState<CreateDirectPairLinkResultDto | null>(null);
  const [generatingPairLink, setGeneratingPairLink] = React.useState(false);
  const [copiedPairLink, setCopiedPairLink] = React.useState(false);

  const diagGenRef = React.useRef(0);

  React.useEffect(() => {
    setAliasDraft(device.alias);
  }, [device.alias, device.deviceId]);

  const tone = resolveDeviceColorTone(device.colorToken);
  const isConnected = device.status === 'connected';
  const isConnecting = device.status === 'connecting' || togglingConnection;
  const linkLabel = formatDeviceActiveLinkLabel(device.activeLinkKind, tCommon);
  const defaultDisplayName =
    device.hostname?.trim() ||
    (device.isLocal
      ? t('sections.devices.localComputerDefaultName')
      : device.deviceId);

  const routeOverrideOptions = React.useMemo<readonly SettingsSelectOption[]>(
    () => [
      { value: 'inherit', label: t('sections.devices.routeOverrideInherit') },
      {
        value: 'lan_tailscale_relay',
        label: t('sections.devices.routeOverrideLanTailscaleRelay'),
      },
      {
        value: 'lan_relay_tailscale',
        label: t('sections.devices.routeOverrideLanRelayTailscale'),
      },
      { value: 'direct_only', label: t('sections.devices.routeOverrideDirectOnly') },
      { value: 'relay_only', label: t('sections.devices.routeOverrideRelayOnly') },
    ],
    [t],
  );

  const loadL3Diagnostics = React.useCallback(async () => {
    if (!isConnected) return;
    const gen = ++diagGenRef.current;
    setCredsLoading(true);
    try {
      const client = getVerdorClient();
      const scopedClient = getSettingsScopedClient(device.deviceId);
      const [summaryRes, credsRes] = await Promise.all([
        typeof scopedClient.getConfigSummary === 'function'
          ? scopedClient.getConfigSummary().catch(() => null)
          : Promise.resolve(null),
        typeof client.devices?.listDirectCredentials === 'function'
          ? client.devices.listDirectCredentials(device.deviceId).catch(() => [])
          : Promise.resolve([]),
      ]);
      if (diagGenRef.current !== gen) return;
      if (summaryRes) {
        setHostSummary(summaryRes);
      }
      setCredentials(credsRes);
    } finally {
      if (diagGenRef.current === gen) {
        setCredsLoading(false);
      }
    }
  }, [device.deviceId, isConnected]);

  React.useEffect(() => {
    if (diagOpen && isConnected) {
      void loadL3Diagnostics();
    }
    return () => {
      diagGenRef.current += 1;
    };
  }, [diagOpen, isConnected, loadL3Diagnostics]);

  const handleCommitAlias = React.useCallback(async () => {
    const trimmed = aliasDraft.trim();
    if (trimmed === device.alias.trim()) return;
    setSavingMeta(true);
    onActionError?.(null);
    try {
      await updateDeviceMeta(device.deviceId, { alias: trimmed });
    } catch (err) {
      setAliasDraft(device.alias);
      onActionError?.(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingMeta(false);
    }
  }, [aliasDraft, device.alias, device.deviceId, onActionError, updateDeviceMeta]);

  const handleSelectColor = React.useCallback(
    async (colorId: DeviceColorId) => {
      setColorPopoverOpen(false);
      if (colorId === device.colorToken) return;
      setSavingMeta(true);
      onActionError?.(null);
      try {
        await updateDeviceMeta(device.deviceId, { colorToken: colorId });
      } catch (err) {
        onActionError?.(err instanceof Error ? err.message : String(err));
      } finally {
        setSavingMeta(false);
      }
    },
    [device.colorToken, device.deviceId, onActionError, updateDeviceMeta],
  );

  const handleToggleConnection = React.useCallback(async () => {
    if (togglingConnection) return;
    setTogglingConnection(true);
    onActionError?.(null);
    try {
      if (isConnected || device.reconnecting) {
        await disconnectDevice(device.deviceId);
      } else {
        await connectDevice(device.deviceId);
      }
    } catch (err) {
      onActionError?.(err instanceof Error ? err.message : String(err));
    } finally {
      setTogglingConnection(false);
    }
  }, [
    connectDevice,
    device.deviceId,
    device.reconnecting,
    disconnectDevice,
    isConnected,
    onActionError,
    togglingConnection,
  ]);

  const handleUpdateAutoConnect = React.useCallback(
    async (next: boolean) => {
      setSavingMeta(true);
      onActionError?.(null);
      try {
        await updateDeviceMeta(device.deviceId, { autoConnect: next });
      } catch (err) {
        onActionError?.(err instanceof Error ? err.message : String(err));
      } finally {
        setSavingMeta(false);
      }
    },
    [device.deviceId, onActionError, updateDeviceMeta],
  );

  const handleUpdateRoutePolicy = React.useCallback(
    async (next: string) => {
      setSavingMeta(true);
      onActionError?.(null);
      try {
        await updateDeviceMeta(device.deviceId, { routePolicy: next as DeviceRoutePolicy });
      } catch (err) {
        onActionError?.(err instanceof Error ? err.message : String(err));
      } finally {
        setSavingMeta(false);
      }
    },
    [device.deviceId, onActionError, updateDeviceMeta],
  );

  const handleUpdateCookieSync = React.useCallback(
    async (next: boolean) => {
      setSavingMeta(true);
      onActionError?.(null);
      try {
        await updateDeviceMeta(device.deviceId, { allowBrowserCookieSync: next });
      } catch (err) {
        onActionError?.(err instanceof Error ? err.message : String(err));
      } finally {
        setSavingMeta(false);
      }
    },
    [device.deviceId, onActionError, updateDeviceMeta],
  );

  const handleProbeRoutes = React.useCallback(async () => {
    if (probing) return;
    setProbing(true);
    onActionError?.(null);
    try {
      const res = await probeDeviceRoutes(device.deviceId);
      const nextLinkLabel = formatDeviceActiveLinkLabel(res.activeLinkKind, tCommon);
      pushToast(
        res.promoted
          ? t('sections.devices.probeRoutePromoted', { link: nextLinkLabel })
          : t('sections.devices.probeRouteUnchanged', { link: nextLinkLabel }),
      );
    } catch (err) {
      onActionError?.(err instanceof Error ? err.message : String(err));
    } finally {
      setProbing(false);
    }
  }, [device.deviceId, onActionError, probeDeviceRoutes, probing, pushToast, t, tCommon]);

  const handleUpdateHostDirectSetting = React.useCallback(
    async (patch: {
      readonly directAdvertiseEndpointsToHub?: boolean;
      readonly directAllowPublicWan?: boolean;
    }) => {
      if (!isConnected || savingHostSetting) return;
      const scopedClient = getSettingsScopedClient(device.deviceId);
      if (typeof scopedClient.updateSettings !== 'function') return;
      setSavingHostSetting(true);
      onActionError?.(null);
      try {
        const updated = await scopedClient.updateSettings(patch);
        setHostSummary(updated);
      } catch (err) {
        onActionError?.(err instanceof Error ? err.message : String(err));
      } finally {
        setSavingHostSetting(false);
      }
    },
    [device.deviceId, isConnected, onActionError, savingHostSetting],
  );

  const handleGeneratePairLink = React.useCallback(async () => {
    if (!isConnected || generatingPairLink) return;
    const devicesApi = getVerdorClient().devices;
    if (typeof devicesApi?.generateDirectPairLink !== 'function') return;
    setGeneratingPairLink(true);
    onActionError?.(null);
    try {
      const res = await devicesApi.generateDirectPairLink(device.deviceId);
      setPairLink(res);
    } catch (err) {
      onActionError?.(err instanceof Error ? err.message : String(err));
    } finally {
      setGeneratingPairLink(false);
    }
  }, [device.deviceId, generatingPairLink, isConnected, onActionError]);

  const handleCopyPairLink = React.useCallback(async () => {
    if (!pairLink?.pairUri) return;
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      try {
        await navigator.clipboard.writeText(pairLink.pairUri);
        setCopiedPairLink(true);
        pushToast(tCommon('actions.copied'));
        window.setTimeout(() => setCopiedPairLink(false), 1800);
      } catch {
        // 非安全上下文静默忽略
      }
    }
  }, [pairLink?.pairUri, pushToast, tCommon]);

  const handleRevokeCredential = React.useCallback(
    async (credentialId: string) => {
      if (!isConnected || revokingCredId) return;
      const devicesApi = getVerdorClient().devices;
      if (typeof devicesApi?.revokeDirectCredential !== 'function') return;
      setRevokingCredId(credentialId);
      onActionError?.(null);
      try {
        const ok = await devicesApi.revokeDirectCredential(device.deviceId, credentialId);
        if (ok) {
          setCredentials((prev) => prev.filter((item) => item.credentialId !== credentialId));
        }
      } catch (err) {
        onActionError?.(err instanceof Error ? err.message : String(err));
      } finally {
        setRevokingCredId(null);
      }
    },
    [device.deviceId, isConnected, onActionError, revokingCredId],
  );

  const fingerprintDisplay = React.useMemo(() => {
    const fp = device.directCertSha256?.trim();
    if (!fp) return '—';
    return fp.length > 12 ? `${fp.slice(0, 8)} · ${fp}` : fp;
  }, [device.directCertSha256]);

  const cutoverDisplay = React.useMemo(() => {
    const parts: string[] = [];
    if (typeof device.lastRouteSwitchAtUnixMs === 'number' && device.lastRouteSwitchAtUnixMs > 0) {
      parts.push(new Date(device.lastRouteSwitchAtUnixMs).toLocaleTimeString());
    }
    if (device.lastRouteSwitchReason?.trim()) {
      parts.push(device.lastRouteSwitchReason.trim());
    }
    return parts.length > 0 ? parts.join(' · ') : '—';
  }, [device.lastRouteSwitchAtUnixMs, device.lastRouteSwitchReason]);

  return (
    <div
      data-slot={`settings-device-card-${device.deviceId}`}
      className="rounded-xl border border-border/75 bg-card/70 tx-fast"
    >
      {/* 主行：色板选择 + 行内别名 + 自然语言链路徽标 + 独立连断 + 展开详情 */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          {/* 8 档幽篁语义色板选择 Popover */}
          <Popover open={colorPopoverOpen} onOpenChange={setColorPopoverOpen}>
            <PopoverTrigger
              type="button"
              data-slot={`device-color-trigger-${device.deviceId}`}
              aria-label={t('sections.devices.pickColorAria')}
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-border/75 tx-fast cursor-pointer hover:border-emphasis/45"
              style={{ backgroundColor: tone.softBg }}
            >
              <span
                aria-hidden="true"
                className="size-3 rounded-full"
                style={{ backgroundColor: tone.dotColor }}
              />
            </PopoverTrigger>
            <PopoverContent
              align="start"
              sideOffset={6}
              data-slot={`device-color-popover-${device.deviceId}`}
              className="w-[212px] p-2 select-none"
            >
              <PopoverSectionLabel title={t('sections.devices.pickColorAria')} />
              <div className="mt-1.5 grid grid-cols-4 gap-1.5">
                {DEVICE_COLOR_TONES.map((entry) => {
                  const active = entry.id === device.colorToken;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      data-slot={`device-color-swatch-${device.deviceId}-${entry.id}`}
                      aria-label={tCommon(entry.i18nKey)}
                      title={tCommon(entry.i18nKey)}
                      onClick={() => void handleSelectColor(entry.id)}
                      className={cn(
                        'inline-flex h-8 w-full items-center justify-center rounded-md border tx-fast cursor-pointer',
                        active
                          ? 'border-foreground/60 ring-1 ring-foreground/25'
                          : 'border-border/60 hover:border-emphasis/50',
                      )}
                      style={{ backgroundColor: entry.softBg }}
                    >
                      <span
                        className="inline-flex size-4 items-center justify-center rounded-full"
                        style={{ backgroundColor: entry.dotColor }}
                      >
                        {active ? (
                          <Check className="size-2.5 text-background" strokeWidth={2.5} />
                        ) : null}
                      </span>
                    </button>
                  );
                })}
              </div>
            </PopoverContent>
          </Popover>

          <span
            aria-hidden="true"
            className="hidden size-7 shrink-0 items-center justify-center rounded-md bg-muted/50 text-muted-foreground sm:inline-flex"
          >
            {device.isLocal ? (
              <Laptop className="size-3.5" strokeWidth={1.75} />
            ) : (
              <Server className="size-3.5" strokeWidth={1.75} />
            )}
          </span>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                type="text"
                data-slot={`device-alias-input-${device.deviceId}`}
                aria-label={t('sections.devices.aliasPlaceholder')}
                placeholder={defaultDisplayName}
                value={aliasDraft}
                disabled={savingMeta}
                onChange={(e) => setAliasDraft(e.target.value)}
                onBlur={() => void handleCommitAlias()}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleCommitAlias();
                    e.currentTarget.blur();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    setAliasDraft(device.alias);
                    e.currentTarget.blur();
                  }
                }}
                className="h-7 min-w-[110px] max-w-[220px] rounded-md border border-transparent bg-transparent px-1.5 text-[13.5px] font-medium text-foreground placeholder:text-foreground/85 select-text tx-fast hover:border-border/75 focus:border-primary/60 focus:bg-background focus:outline-none"
              />

              <StatusMicroBadge
                tone={isConnected ? 'primary' : device.status === 'error' ? 'amber' : 'muted'}
                data-slot={`device-link-badge-${device.deviceId}`}
                className="tabular-nums"
              >
                {linkLabel}
                {isConnected &&
                !device.isLocalTransport &&
                typeof device.latencyMs === 'number'
                  ? ` · ${Math.round(device.latencyMs)} ms`
                  : ''}
                {device.reconnecting ? ` · ${tCommon('deviceScope.reconnectingTag')}` : ''}
              </StatusMicroBadge>
            </div>

            {device.alias.trim() && device.hostname.trim() && device.alias.trim() !== device.hostname.trim() ? (
              <div className="mt-0.5 truncate pl-1.5 text-[11.5px] text-muted-foreground">
                {device.hostname}
                {device.osArch ? ` · ${device.osArch}` : ''}
              </div>
            ) : device.osArch ? (
              <div className="mt-0.5 truncate pl-1.5 text-[11.5px] text-muted-foreground">
                {device.osArch}
              </div>
            ) : null}
          </div>
        </div>

        {/* 右侧：独立连/断开关与详情展开键 */}
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            variant={isConnected || device.reconnecting ? 'outline' : 'default'}
            size="sm"
            disabled={isConnecting}
            data-slot={`device-connect-toggle-${device.deviceId}`}
            onClick={() => void handleToggleConnection()}
            className="h-7 px-2.5 text-[12px]"
          >
            {isConnecting ? (
              <>
                <Loader2 className="size-3 animate-spin" strokeWidth={1.75} aria-hidden="true" />
                <span>{t('sections.devices.connecting')}</span>
              </>
            ) : isConnected || device.reconnecting ? (
              <span>{tCommon('deviceScope.disconnectAction')}</span>
            ) : (
              <span>{tCommon('deviceScope.connectAction')}</span>
            )}
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            data-slot={`device-expand-btn-${device.deviceId}`}
            aria-expanded={expanded}
            aria-label={expanded ? tCommon('actions.collapse') : tCommon('actions.expand')}
            onClick={() => setExpanded((prev) => !prev)}
            className="text-muted-foreground hover:text-foreground"
          >
            <ChevronDown
              className={cn(
                'size-4 transition-transform duration-150',
                expanded && 'rotate-180',
              )}
              strokeWidth={1.75}
              aria-hidden="true"
            />
          </Button>
        </div>
      </div>

      {/* 展开详情抽屉：自动接入、单机策略覆写、远端 Cookie 授权、测速优化与 L3 诊断 */}
      {expanded ? (
        <div
          data-slot={`device-detail-panel-${device.deviceId}`}
          className="space-y-4 border-t border-border/65 px-4 py-3.5"
        >
          {/* 1. 启动时自动并行接入 */}
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-medium text-foreground">
                {t('sections.devices.autoConnectLabel')}
              </div>
              <div className="mt-0.5 text-[12px] text-muted-foreground">
                {t('sections.devices.autoConnectDescription')}
              </div>
            </div>
            <SettingsSwitch
              checked={device.autoConnect}
              disabled={savingMeta}
              onCheckedChange={(next) => void handleUpdateAutoConnect(next)}
              ariaLabel={t('sections.devices.autoConnectLabel')}
              dataSlot={`device-auto-connect-${device.deviceId}`}
            />
          </div>

          {/* 2. 单设备链路策略覆写 */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-medium text-foreground">
                {t('sections.devices.routeOverrideLabel')}
              </div>
            </div>
            <SettingsSelect
              ariaLabel={t('sections.devices.routeOverrideLabel')}
              dataSlot={`device-route-policy-${device.deviceId}`}
              disabled={savingMeta}
              value={device.routePolicy}
              options={routeOverrideOptions}
              onValueChange={(next) => void handleUpdateRoutePolicy(next)}
              className="min-w-[210px]"
            />
          </div>

          {/* 3. 远端设备专属：客户端本地显式授权同步本机内置浏览器登录态（默认关闭） */}
          {!device.isLocal ? (
            <div className="flex items-center justify-between gap-4 rounded-lg border border-amber/30 bg-amber/5 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-[13px] font-medium text-foreground">
                  <ShieldAlert
                    className="size-3.5 shrink-0 text-amber"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <span>{t('sections.devices.cookieSyncLabel')}</span>
                </div>
                <div className="mt-0.5 text-[12px] leading-relaxed text-muted-foreground">
                  {t('sections.devices.cookieSyncDescription')}
                </div>
              </div>
              <SettingsSwitch
                checked={Boolean(device.allowBrowserCookieSync)}
                disabled={savingMeta}
                onCheckedChange={(next) => void handleUpdateCookieSync(next)}
                ariaLabel={t('sections.devices.cookieSyncLabel')}
                dataSlot={`device-cookie-sync-${device.deviceId}`}
              />
            </div>
          ) : null}

          {/* 4. 立即测速并优化链路 */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={probing}
              data-slot={`device-probe-route-btn-${device.deviceId}`}
              onClick={() => void handleProbeRoutes()}
              className="h-7 gap-1.5 px-2.5 text-[12px]"
            >
              {probing ? (
                <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <Gauge className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              )}
              <span>{t('sections.devices.probeRouteAction')}</span>
            </Button>

            {/* L3 诊断折叠区切换键（全部技术标签源自 diagnostics:multiDevice.*） */}
            <button
              type="button"
              data-slot={`device-l3-diagnostics-toggle-${device.deviceId}`}
              aria-expanded={diagOpen}
              onClick={() => setDiagOpen((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[12px] font-medium text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              <span>
                {diagOpen ? tDiag('details.collapse') : tDiag('details.expand')}
              </span>
              <ChevronDown
                className={cn(
                  'size-3.5 transition-transform duration-150',
                  diagOpen && 'rotate-180',
                )}
                strokeWidth={1.75}
                aria-hidden="true"
              />
            </button>
          </div>

          {/* 5. L3 技术诊断折叠区 */}
          {diagOpen ? (
            <div
              data-slot={`device-l3-diagnostics-panel-${device.deviceId}`}
              className="space-y-3.5 rounded-lg border border-border/75 bg-muted/30 p-3.5 text-[12px]"
            >
              <div className="font-medium text-foreground">
                {tDiag('multiDevice.sectionTitle')}
              </div>

              {device.localNetworkPermissionDenied ? (
                <div
                  role="status"
                  data-slot={`device-local-net-hint-${device.deviceId}`}
                  className="flex items-start gap-2 rounded-md border border-amber/35 bg-amber/10 px-2.5 py-2 text-[11.5px] text-foreground"
                >
                  <AlertTriangle
                    className="mt-0.5 size-3.5 shrink-0 text-amber"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <span>{tDiag('multiDevice.localNetworkPermissionHint')}</span>
                </div>
              ) : null}

              <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div>
                  <dt className="text-[11px] text-muted-foreground">
                    {tDiag('multiDevice.daemonIdLabel')}
                  </dt>
                  <dd className="mt-0.5 truncate font-mono text-[11.5px] text-foreground select-text">
                    {device.daemonId || '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-muted-foreground">
                    {tDiag('multiDevice.activeLinkLabel')}
                  </dt>
                  <dd className="mt-0.5 truncate text-[11.5px] text-foreground">
                    {linkLabel}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-muted-foreground">
                    {tDiag('multiDevice.endpointAddressLabel')}
                  </dt>
                  <dd className="mt-0.5 truncate font-mono text-[11.5px] text-foreground select-text">
                    {device.endpointAddress || '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-muted-foreground">
                    {tDiag('multiDevice.latencyLabel')}
                  </dt>
                  <dd className="mt-0.5 font-mono text-[11.5px] text-foreground tabular-nums">
                    {typeof device.latencyMs === 'number'
                      ? `${Math.round(device.latencyMs)} ms`
                      : '—'}
                  </dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-[11px] text-muted-foreground">
                    {tDiag('multiDevice.certFingerprintLabel')}
                  </dt>
                  <dd className="mt-0.5 break-all font-mono text-[11px] text-foreground select-text">
                    {fingerprintDisplay}
                  </dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-[11px] text-muted-foreground">
                    {tDiag('multiDevice.candidateEndpointsLabel')}
                  </dt>
                  <dd className="mt-0.5 space-y-0.5 font-mono text-[11px] text-foreground select-text">
                    {device.directEndpoints.length > 0 ? (
                      device.directEndpoints.map((ep) => (
                        <div key={`${ep.kind}:${ep.addr}`} className="truncate">
                          [{ep.kind}] {ep.addr}
                        </div>
                      ))
                    ) : (
                      <span>—</span>
                    )}
                  </dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-[11px] text-muted-foreground">
                    {tDiag('multiDevice.lastCutoverLabel')}
                  </dt>
                  <dd className="mt-0.5 text-[11.5px] text-foreground select-text">
                    {cutoverDisplay}
                  </dd>
                </div>
              </dl>

              {/* 已连宿主直连服务端设置开关、离线配对链接生成与直连凭据吊销 */}
              {isConnected ? (
                <div className="space-y-3 border-t border-border/65 pt-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="text-[12px] font-medium text-foreground">
                        {t('sections.devices.advertiseToHubLabel')}
                      </div>
                      <div className="mt-0.5 text-[11.5px] text-muted-foreground">
                        {t('sections.devices.advertiseToHubDescription')}
                      </div>
                    </div>
                    <SettingsSwitch
                      checked={Boolean(hostSummary?.directAdvertiseEndpointsToHub ?? true)}
                      disabled={savingHostSetting}
                      onCheckedChange={(next) =>
                        void handleUpdateHostDirectSetting({
                          directAdvertiseEndpointsToHub: next,
                        })
                      }
                      ariaLabel={t('sections.devices.advertiseToHubLabel')}
                      dataSlot={`device-advertise-hub-${device.deviceId}`}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="text-[12px] font-medium text-foreground">
                        {t('sections.devices.allowPublicWanLabel')}
                      </div>
                      <div className="mt-0.5 text-[11.5px] text-muted-foreground">
                        {t('sections.devices.allowPublicWanDescription')}
                      </div>
                    </div>
                    <SettingsSwitch
                      checked={Boolean(hostSummary?.directAllowPublicWan ?? false)}
                      disabled={savingHostSetting}
                      onCheckedChange={(next) =>
                        void handleUpdateHostDirectSetting({
                          directAllowPublicWan: next,
                        })
                      }
                      ariaLabel={t('sections.devices.allowPublicWanLabel')}
                      dataSlot={`device-allow-wan-${device.deviceId}`}
                    />
                  </div>

                  {/* 10 分钟一次性离线直连配对链接 */}
                  <div className="space-y-2 border-t border-border/60 pt-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="text-[12px] font-medium text-foreground">
                          {t('sections.devices.pairLinkTitle')}
                        </div>
                        <div className="mt-0.5 text-[11.5px] text-muted-foreground">
                          {t('sections.devices.pairLinkDescription')}
                        </div>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={generatingPairLink}
                        data-slot={`device-generate-pair-link-btn-${device.deviceId}`}
                        onClick={() => void handleGeneratePairLink()}
                        className="h-7 shrink-0 gap-1.5 px-2.5 text-[11.5px]"
                      >
                        {generatingPairLink ? (
                          <Loader2
                            className="size-3 animate-spin"
                            strokeWidth={1.75}
                            aria-hidden="true"
                          />
                        ) : (
                          <Link2 className="size-3" strokeWidth={1.75} aria-hidden="true" />
                        )}
                        <span>{t('sections.devices.generatePairLinkAction')}</span>
                      </Button>
                    </div>

                    {pairLink?.pairUri ? (
                      <div
                        data-slot={`device-pair-link-box-${device.deviceId}`}
                        className="flex items-center justify-between gap-2 rounded-md border border-border bg-background/85 px-2.5 py-1.5"
                      >
                        <code
                          data-slot={`device-pair-link-uri-${device.deviceId}`}
                          className="min-w-0 flex-1 truncate font-mono text-[11px] text-foreground select-text"
                        >
                          {pairLink.pairUri}
                        </code>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          data-slot={`device-copy-pair-link-btn-${device.deviceId}`}
                          onClick={() => void handleCopyPairLink()}
                          className="h-6 shrink-0 gap-1 px-2 text-[11px]"
                        >
                          {copiedPairLink ? (
                            <Check className="size-3 text-emphasis" strokeWidth={2} />
                          ) : (
                            <Copy className="size-3" strokeWidth={1.75} />
                          )}
                          <span>
                            {copiedPairLink
                              ? tCommon('actions.copied')
                              : t('sections.devices.copyPairLinkAction')}
                          </span>
                        </Button>
                      </div>
                    ) : null}
                  </div>

                  {/* 已授信直连客户端凭据清单与吊销 */}
                  <div className="space-y-2 border-t border-border/60 pt-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-medium text-foreground">
                        {tDiag('multiDevice.credentialsHeading')}
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={credsLoading}
                        data-slot={`device-refresh-creds-btn-${device.deviceId}`}
                        onClick={() => void loadL3Diagnostics()}
                        className="h-6 gap-1 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                      >
                        <RefreshCw
                          className={cn('size-3', credsLoading && 'animate-spin')}
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                        <span>{tDiag('multiDevice.refreshCredentialAction')}</span>
                      </Button>
                    </div>

                    {credentials.length === 0 ? (
                      <div className="text-[11.5px] text-muted-foreground">
                        {tDiag('multiDevice.credentialsEmpty')}
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {credentials.map((cred) => (
                          <div
                            key={cred.credentialId}
                            data-slot={`device-cred-row-${cred.credentialId}`}
                            className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-background/80 px-2.5 py-1.5"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-[11.5px] font-medium text-foreground">
                                {cred.deviceName || cred.clientId}
                              </div>
                              <div className="truncate font-mono text-[10.5px] text-muted-foreground select-text">
                                {cred.tokenPrefix}
                                {cred.clientKind ? ` · ${cred.clientKind}` : ''}
                              </div>
                            </div>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={revokingCredId === cred.credentialId}
                              data-slot={`device-revoke-cred-btn-${cred.credentialId}`}
                              onClick={() => void handleRevokeCredential(cred.credentialId)}
                              className="h-6 shrink-0 gap-1 px-2 text-[11px] text-destructive hover:bg-destructive/10 hover:text-destructive"
                            >
                              <Trash2 className="size-3" strokeWidth={1.75} aria-hidden="true" />
                              <span>{tDiag('multiDevice.revokeCredentialAction')}</span>
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
DeviceCardItem.displayName = 'DeviceCardItem';
