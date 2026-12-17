/**
 * `[Renderer]` 设置页面「电脑操作」独立一级分区（`scope: 'device'`，与「浏览器」视觉镜像对等）。
 *
 * @remarks
 * 采用开放式大图标开篇与渐进披露排布：
 * 1. 顶部大号 `Monitor` 图标 + 「允许智能体操作此电脑」主开关（`settings-row-computer-use`），
 *    纯 Web 或远端连接时自动诚实禁用并给出自然中文说明；
 * 2. 开启后以纸墨分隔线展开系统权限引导（仅缺失辅助功能或屏幕录制权限时出现）、
 *    「感知与安全」（观察时附带窗口画面开关 `settings-row-computer-use-images`）与
 *    开放式平铺「已授权软件」清单（支持单个撤销与全部撤销）。
 */

import * as React from 'react';
import { Monitor } from 'lucide-react';
import type { GetConfigSummaryResponse__Output } from '@shared/types/index';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities, getVerdorClient } from '@/platform';
import { useComputerStore } from '@/stores/computer.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import {
  SettingsGroupCard,
  SettingsRow,
  SettingsSectionDivider,
  SettingsSwitch,
} from '../components/SettingRow';

// ==============================
// 导出属性契约与电脑操作独立分区组件
// ==============================

/** {@link ComputerSection} 组件输入属性。 */
export interface ComputerSectionProps {
  /** 可选：来自跨分组搜索或外部入口的定位聚焦行标识。 */
  readonly focusRowId?: string | null;
}

/**
 * `[Renderer]` 设置页面「电脑操作」独立一级分区。
 */
export const ComputerSection: React.FC<ComputerSectionProps> = ({ focusRowId }) => {
  const pushToast = useUiStore((s) => s.pushToast);

  const connectionStatus = useConnectionStore((s) => s.connection.status);
  const isLocalTransport = useConnectionStore((s) => s.connection.isLocalTransport === true);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);
  const nodeKey = activeNodeId || endpointAddress || 'default';
  const isConnected = connectionStatus === 'connected';

  const [summaryLoading, setSummaryLoading] = React.useState(false);
  const [computerUseEnabled, setComputerUseEnabled] = React.useState(false);
  const [computerUseImagesEnabled, setComputerUseImagesEnabled] = React.useState(false);
  const [computerSaving, setComputerSaving] = React.useState(false);

  const computerStatus = useComputerStore((s) => s.status);
  const [computerAllowedApps, setComputerAllowedApps] = React.useState<string[]>(() =>
    Array.isArray(computerStatus?.allowedApps) ? [...computerStatus.allowedApps] : [],
  );

  const platformCaps = getPlatformCapabilities();
  const canUseComputerControl = platformCaps.canUseComputerControl;

  const requestGenRef = React.useRef(0);
  const activeNodeKeyRef = React.useRef(nodeKey);

  const fetchSummary = React.useCallback(async () => {
    if (!isConnected || !canUseComputerControl || !isLocalTransport) {
      return;
    }
    const gen = ++requestGenRef.current;
    const expectedNode = activeNodeKeyRef.current;
    setSummaryLoading(true);
    try {
      const data: GetConfigSummaryResponse__Output = await getVerdorClient().getConfigSummary();
      if (requestGenRef.current !== gen || activeNodeKeyRef.current !== expectedNode) return;
      setComputerUseEnabled(Boolean(data.computerUseEnabled));
      setComputerUseImagesEnabled(Boolean(data.computerUseImagesEnabled));
      setComputerAllowedApps(
        Array.isArray(data.computerUseAllowedApps?.appIds)
          ? [...data.computerUseAllowedApps.appIds]
          : [],
      );
    } catch {
      if (requestGenRef.current !== gen || activeNodeKeyRef.current !== expectedNode) return;
    } finally {
      if (requestGenRef.current === gen && activeNodeKeyRef.current === expectedNode) {
        setSummaryLoading(false);
      }
    }
  }, [canUseComputerControl, isConnected, isLocalTransport]);

  React.useEffect(() => {
    activeNodeKeyRef.current = nodeKey;
    requestGenRef.current += 1;
    setComputerSaving(false);
    setComputerUseEnabled(false);
    setComputerUseImagesEnabled(false);
    void fetchSummary();
    return () => {
      requestGenRef.current += 1;
    };
  }, [fetchSummary, nodeKey]);

  React.useEffect(() => {
    if (canUseComputerControl && isConnected && isLocalTransport) {
      void useComputerStore.getState().refreshStatus();
    }
  }, [canUseComputerControl, isConnected, isLocalTransport, nodeKey]);

  React.useEffect(() => {
    if (Array.isArray(computerStatus?.allowedApps)) {
      setComputerAllowedApps([...computerStatus.allowedApps]);
    }
  }, [computerStatus?.allowedApps]);

  const canConfigureComputerUse = canUseComputerControl && isConnected && isLocalTransport;

  const handleToggleComputerUse = async (next: boolean) => {
    if (!canConfigureComputerUse || computerSaving) return;
    const generation = requestGenRef.current;
    const prev = computerUseEnabled;
    setComputerUseEnabled(next);
    setComputerSaving(true);
    try {
      const updated = await getVerdorClient().updateSettings({ computerUseEnabled: next });
      if (generation !== requestGenRef.current) return;
      setComputerUseEnabled(Boolean(updated.computerUseEnabled));
      if (!updated.computerUseEnabled) {
        setComputerUseImagesEnabled(Boolean(updated.computerUseImagesEnabled));
      }
      void useComputerStore.getState().refreshStatus();
    } catch (error) {
      if (generation !== requestGenRef.current) return;
      setComputerUseEnabled(prev);
      pushToast(
        `更新电脑操作开关失败：${error instanceof Error ? error.message : String(error)}`,
        'error',
      );
    } finally {
      if (generation === requestGenRef.current) setComputerSaving(false);
    }
  };

  const handleToggleComputerUseImages = async (next: boolean) => {
    if (!canConfigureComputerUse || computerSaving) return;
    const generation = requestGenRef.current;
    const prev = computerUseImagesEnabled;
    setComputerUseImagesEnabled(next);
    setComputerSaving(true);
    try {
      const updated = await getVerdorClient().updateSettings({ computerUseImagesEnabled: next });
      if (generation !== requestGenRef.current) return;
      setComputerUseImagesEnabled(Boolean(updated.computerUseImagesEnabled));
      void useComputerStore.getState().refreshStatus();
    } catch (error) {
      if (generation !== requestGenRef.current) return;
      setComputerUseImagesEnabled(prev);
      pushToast(
        `更新窗口画面确认开关失败：${error instanceof Error ? error.message : String(error)}`,
        'error',
      );
    } finally {
      if (generation === requestGenRef.current) setComputerSaving(false);
    }
  };

  const handleRevokeComputerAllowedApp = async (targetAppId: string) => {
    if (!canConfigureComputerUse || computerSaving) return;
    const generation = requestGenRef.current;
    const prev = computerAllowedApps;
    const next = prev.filter((id) => id !== targetAppId);
    setComputerAllowedApps(next);
    setComputerSaving(true);
    try {
      const updated = await getVerdorClient().updateSettings({ computerUseAllowedApps: next });
      if (generation !== requestGenRef.current) return;
      setComputerAllowedApps(
        Array.isArray(updated.computerUseAllowedApps?.appIds)
          ? [...updated.computerUseAllowedApps.appIds]
          : next,
      );
      void useComputerStore.getState().refreshStatus();
    } catch (error) {
      if (generation !== requestGenRef.current) return;
      setComputerAllowedApps(prev);
      pushToast(
        `撤销软件授权失败：${error instanceof Error ? error.message : String(error)}`,
        'error',
      );
    } finally {
      if (generation === requestGenRef.current) setComputerSaving(false);
    }
  };

  const handleClearComputerAllowedApps = async () => {
    if (!canConfigureComputerUse || computerSaving) return;
    const generation = requestGenRef.current;
    const prev = computerAllowedApps;
    setComputerAllowedApps([]);
    setComputerSaving(true);
    try {
      const updated = await getVerdorClient().updateSettings({ computerUseAllowedApps: [] });
      if (generation !== requestGenRef.current) return;
      setComputerAllowedApps(
        Array.isArray(updated.computerUseAllowedApps?.appIds)
          ? [...updated.computerUseAllowedApps.appIds]
          : [],
      );
      void useComputerStore.getState().refreshStatus();
    } catch (error) {
      if (generation !== requestGenRef.current) return;
      setComputerAllowedApps(prev);
      pushToast(
        `清空已授权软件失败：${error instanceof Error ? error.message : String(error)}`,
        'error',
      );
    } finally {
      if (generation === requestGenRef.current) setComputerSaving(false);
    }
  };

  const handleOpenComputerPermissions = async (kind: 'accessibility' | 'screen_recording') => {
    const res = await useComputerStore.getState().openSystemPermissionSettings(kind);
    if (!res.ok) {
      pushToast(res.errorMessage || '未能打开系统权限设置，请手动在系统设置中开启授权', 'warning');
    }
  };

  const accessEnabled = canConfigureComputerUse && computerUseEnabled;
  const showDetailSections =
    canConfigureComputerUse &&
    (computerUseEnabled ||
      focusRowId === 'settings-row-computer-use-images' ||
      focusRowId === 'settings-row-computer-use-apps');

  const missingAccessibilityPermission =
    computerStatus?.capabilities.accessibilityPermission === 'missing';
  const missingScreenRecordingPermission =
    computerUseImagesEnabled &&
    computerStatus?.capabilities.screenRecordingPermission === 'missing';
  const canOpenNativePermissionSettings =
    !computerStatus?.capabilities.platform ||
    computerStatus.capabilities.platform === 'darwin';
  const showComputerPermissionGuide =
    showDetailSections && (missingAccessibilityPermission || missingScreenRecordingPermission);

  const heroDescription = !canUseComputerControl
    ? '网页端暂不支持本机电脑操作，请使用幽篁桌面端连接本机后开启。'
    : !isConnected
      ? '连接本机设备后即可管理电脑操作权限。'
      : !isLocalTransport
        ? '当前连接的是远端设备，电脑操作仅支持在桌面端本机连接时开启。'
        : summaryLoading
          ? '正在读取电脑操作权限…'
          : '每个软件仅首次操作时请求你的授权，之后免重复确认并随时可撤销。';

  return (
    <div
      data-slot="settings-computer-section"
      aria-label="电脑操作"
      className="flex flex-col gap-6"
    >
      {/* 顶部大图标 Hero 主开关（与「浏览器」分区视觉镜像对等） */}
      <div
        data-slot="settings-computer-use-enabled-row"
        data-settings-row-id="settings-row-computer-use"
        className={cn(
          '-mx-3 flex min-h-[68px] items-center gap-4 rounded-lg p-3 tx-fast hover:bg-accent/40',
          focusRowId === 'settings-row-computer-use' && 'settings-row-focus-pulse',
        )}
      >
        <Monitor
          className="mx-0.5 hidden size-9 shrink-0 text-foreground/85 md:block"
          strokeWidth={1.6}
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1">
          <h2 className="text-[15.5px] font-semibold leading-6 tracking-[-0.015em] text-foreground">
            允许智能体操作此电脑
          </h2>
          <p className="mt-1 text-[13px] leading-5 text-muted-foreground">{heroDescription}</p>
        </div>
        <SettingsSwitch
          checked={accessEnabled}
          disabled={!canConfigureComputerUse || summaryLoading || computerSaving}
          onCheckedChange={(checked) => void handleToggleComputerUse(checked)}
          ariaLabel="允许智能体操作此电脑"
          dataSlot="settings-computer-use-enabled-switch"
        />
      </div>

      {/* 系统权限引导条（仅在缺失系统辅助功能或屏幕录制权限时显示） */}
      {showComputerPermissionGuide ? (
        <div
          data-slot="settings-computer-use-permission-guide"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber/35 bg-amber/10 px-4 py-3"
        >
          <div className="min-w-0 flex-1 text-[12.5px] leading-relaxed text-foreground">
            {missingAccessibilityPermission
              ? '尚未获得系统辅助操作权限，请先在系统设置中授权后再让智能体操作桌面软件。'
              : '尚未获得系统屏幕录制权限，暂时无法在观察时附带单帧窗口画面。'}
          </div>
          {canOpenNativePermissionSettings ? (
            <button
              type="button"
              data-slot="settings-computer-use-open-permissions"
              onClick={() =>
                void handleOpenComputerPermissions(
                  missingAccessibilityPermission ? 'accessibility' : 'screen_recording',
                )
              }
              className="inline-flex h-7 shrink-0 items-center rounded-md border border-border bg-background px-2.5 text-[12px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
            >
              打开系统设置
            </button>
          ) : null}
        </div>
      ) : null}

      {showDetailSections ? (
        <>
          <SettingsSectionDivider />

          {/* 章节 1：感知与安全 */}
          <SettingsGroupCard title="感知与安全" dataSlot="settings-computer-use-perception-card">
            <SettingsRow
              rowId="settings-row-computer-use-images"
              focused={focusRowId === 'settings-row-computer-use-images'}
              dataSlot="settings-computer-use-images-row"
              title="允许观察时附带窗口画面"
              description={
                accessEnabled
                  ? '开启后，智能体在读取已授权应用窗口时可获取该单窗画面以辅助理解界面。'
                  : '请先开启上方电脑操作权限。'
              }
            >
              <SettingsSwitch
                checked={computerUseImagesEnabled}
                disabled={!accessEnabled || summaryLoading || computerSaving}
                onCheckedChange={(checked) => void handleToggleComputerUseImages(checked)}
                ariaLabel="允许观察时附带窗口画面"
                dataSlot="settings-computer-use-images-switch"
              />
            </SettingsRow>
          </SettingsGroupCard>

          <SettingsSectionDivider />

          {/* 章节 2：已授权软件（开放式平铺清单，零冗余虚线套框） */}
          <SettingsGroupCard
            rowId="settings-row-computer-use-apps"
            focused={focusRowId === 'settings-row-computer-use-apps'}
            dataSlot="settings-computer-use-allowed-apps"
            title={
              <span className="inline-flex items-center gap-2">
                <span>已授权软件</span>
                {computerAllowedApps.length > 0 ? (
                  <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-normal text-muted-foreground tabular">
                    {computerAllowedApps.length}
                  </span>
                ) : null}
              </span>
            }
            description="以下软件已通过首次确认，智能体后续可直接读取与操作；撤销后将立即停止当前控制，下次访问时重新请求授权。"
            headerRight={
              computerAllowedApps.length > 1 ? (
                <button
                  type="button"
                  disabled={summaryLoading || computerSaving}
                  data-slot="settings-computer-use-clear-apps"
                  onClick={() => void handleClearComputerAllowedApps()}
                  className="inline-flex h-7 shrink-0 items-center rounded-md border border-border bg-background px-2.5 text-[12px] font-medium text-muted-foreground tx-fast cursor-pointer hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
                >
                  全部撤销
                </button>
              ) : null
            }
          >
            {computerAllowedApps.length === 0 ? (
              <p
                data-slot="settings-computer-use-allowed-apps-empty"
                className="py-2 text-[13px] leading-5 text-muted-foreground"
              >
                暂未授权任何软件。当智能体首次需要操作某个桌面软件时，会在对话输入区上方或悬浮控制条中提示你确认。
              </p>
            ) : (
              <ul className="flex flex-col">
                {computerAllowedApps.map((appId) => (
                  <li
                    key={appId}
                    data-slot="settings-computer-use-allowed-app-item"
                    data-app-id={appId}
                    className="-mx-3 flex min-h-[48px] items-center justify-between gap-3 rounded-lg px-3 py-2 tx-fast hover:bg-accent/40"
                  >
                    <span className="min-w-0 truncate font-mono text-[12.5px] text-foreground select-text">
                      {appId}
                    </span>
                    <button
                      type="button"
                      disabled={summaryLoading || computerSaving}
                      data-slot="settings-computer-use-revoke-app"
                      onClick={() => void handleRevokeComputerAllowedApp(appId)}
                      className="inline-flex h-7 shrink-0 items-center rounded-md border border-border bg-background px-2.5 text-[12px] font-medium text-muted-foreground tx-fast cursor-pointer hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
                    >
                      撤销
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </SettingsGroupCard>
        </>
      ) : null}
    </div>
  );
};
ComputerSection.displayName = 'ComputerSection';
