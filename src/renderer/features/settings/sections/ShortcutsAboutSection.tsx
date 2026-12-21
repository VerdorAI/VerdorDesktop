/**
 * `[Renderer]` 设置页面「关于与更新」分区面板。
 *
 * @remarks
 * 采用开放式平铺布局（零双列厚重卡片）：
 * 1. `settings-row-about-version`：品牌标识、Desktop 版本与更新检查；平时仅聚焦展示 Desktop 更新态，
 *    仅当检测到后台服务（Daemon）有新版本、正在升级、忙碌确认、检查异常或存在随包内置新版时，
 *    在下方条件多开一行跳出展示服务更新与操作；
 * 2. 「软件与服务」：更新频道切换（稳定版 / 预览版 / 每日构建）与本机服务运行方式
 *    （`settings-row-local-launch-mode`：随应用启动与退出 / 后台常驻运行，支持即时无损切换）；
 * 3. `settings-row-diagnostics-hint`：系统诊断与连接自检、复制环境摘要与自定义快捷键轻入口。
 */

import * as React from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Keyboard,
  Loader2,
  PackageCheck,
  RefreshCw,
} from 'lucide-react';
import { clampPercentInt } from '@shared/contracts/apis/updater';
import type { DesktopUpdaterSnapshot, UpdateChannel } from '@shared/contracts/desktop-api';
import type { LocalRuntimeLaunchMode } from '@shared/types/index';
import { AsyncActionButton } from '@/components/common';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import { VerdorBrandIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { LinkedServiceUpdatePanel } from '../components/LinkedServiceUpdatePanel';
import { ReleaseNotesDialog } from '../components/ReleaseNotesDialog';
import {
  SettingsConditionalSubRow,
  SettingsGroupCard,
  SettingsRow,
  SettingsSectionDivider,
} from '../components/SettingRow';

// ==============================
// 导出属性契约与常量定义
// ==============================

/** {@link ShortcutsAboutSection} 组件输入属性。 */
export interface ShortcutsAboutSectionProps {
  /** 可选：来自跨分组搜索或外部入口的定位聚焦行标识。 */
  readonly focusRowId?: string | null;
}

const UPDATE_CHANNEL_OPTIONS: ReadonlyArray<{
  readonly value: UpdateChannel;
  readonly label: string;
  readonly hint: string;
}> = Object.freeze([
  {
    value: 'stable',
    label: '稳定版',
    hint: '仅接收经过完整验证的正式发行版本',
  },
  {
    value: 'beta',
    label: '预览版',
    hint: '含 Beta 与 RC 候选版，提前体验新特性',
  },
  {
    value: 'nightly',
    label: '每日构建',
    hint: '跟随最新开发进度，每日自动构建',
  },
]);

const LAUNCH_MODE_OPTIONS: ReadonlyArray<{
  readonly value: LocalRuntimeLaunchMode;
  readonly label: string;
  readonly description: string;
  readonly dataSlot: string;
}> = Object.freeze([
  {
    value: 'ephemeral',
    label: '随应用启动与退出',
    description: '打开幽篁时自动就绪，退出后随之退出，不占用后台资源',
    dataSlot: 'settings-launch-mode-ephemeral',
  },
  {
    value: 'persistent',
    label: '后台常驻运行',
    description: '关闭窗口后继续在后台执行任务，重新打开即可接续进度',
    dataSlot: 'settings-launch-mode-persistent',
  },
]);

// ==============================
// 导出关于与更新独立分区组件
// ==============================

/**
 * `[Renderer]` 设置页面「关于与更新」独立分区。
 */
export const ShortcutsAboutSection: React.FC<ShortcutsAboutSectionProps> = ({ focusRowId }) => {
  const connection = useConnectionStore((s) => s.connection);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const connect = useConnectionStore((s) => s.connect);

  const localLaunchMode = useUiStore((s) => s.localLaunchMode);
  const setLocalLaunchMode = useUiStore((s) => s.setLocalLaunchMode);
  const setDiagnosticsModalOpen = useUiStore((s) => s.setDiagnosticsModalOpen);
  const setExportLogsModalOpen = useUiStore((s) => s.setExportLogsModalOpen);
  const setSettingsSection = useUiStore((s) => s.setSettingsSection);
  const pushToast = useUiStore((s) => s.pushToast);

  const [updateSnapshot, setUpdateSnapshot] = React.useState<DesktopUpdaterSnapshot | null>(null);
  const [switchingChannel, setSwitchingChannel] = React.useState(false);
  const [applyingBundled, setApplyingBundled] = React.useState(false);
  const [dismissedDesktopBusy, setDismissedDesktopBusy] = React.useState(false);
  const [desktopNotesOpen, setDesktopNotesOpen] = React.useState(false);
  const [copiedEnv, setCopiedEnv] = React.useState(false);
  const desktopProgressPeakRef = React.useRef<{ key: string; value: number }>({
    key: '',
    value: 0,
  });

  // 本机服务运行方式即时切换状态 + 单调代次守卫（incidents/0008）
  const [pendingSwitchMode, setPendingSwitchMode] =
    React.useState<LocalRuntimeLaunchMode | null>(null);
  const [switchingRuntime, setSwitchingRuntime] = React.useState(false);
  const [switchError, setSwitchError] = React.useState<string | null>(null);
  const switchGenRef = React.useRef(0);
  const switchWriteGenRef = React.useRef(0);

  const capabilities = getPlatformCapabilities();
  const isElectronRuntime = capabilities.runtime === 'electron';
  const canUseLocalRuntime = capabilities.canProbeLocalDaemon || capabilities.canSpawnSidecar;
  const nodeKey = activeNodeId || connection.endpointAddress || 'default';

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
      .catch(() => {
        // 静默回退只读版本展示
      });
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

  React.useEffect(() => {
    if (updateSnapshot?.desktop.status === 'blocked_busy') {
      setDismissedDesktopBusy(false);
    }
  }, [
    updateSnapshot?.desktop.status,
    updateSnapshot?.desktop.activeTurnCount,
    updateSnapshot?.desktop.runningTaskCount,
  ]);

  React.useEffect(() => {
    setSwitchError(null);
    return () => {
      switchGenRef.current += 1;
    };
  }, [nodeKey]);

  const displayDesktopVer = updateSnapshot?.desktopVersion
    ? `v${updateSnapshot.desktopVersion}`
    : '—';
  const checking = Boolean(updateSnapshot?.checking);
  const activeChannel: UpdateChannel = updateSnapshot?.channel ?? 'stable';
  const desktopUpdate = updateSnapshot?.desktop;
  const bundledDaemon = desktopUpdate?.bundledDaemon ?? null;
  const serviceUpdate = updateSnapshot?.service ?? null;
  const activeChannelMeta =
    UPDATE_CHANNEL_OPTIONS.find((item) => item.value === activeChannel) ??
    UPDATE_CHANNEL_OPTIONS[0]!;
  const activeLaunchModeMeta =
    LAUNCH_MODE_OPTIONS.find((item) => item.value === localLaunchMode) ?? LAUNCH_MODE_OPTIONS[0]!;

  const handshake = connection.handshake;
  const daemonVersionText =
    connection.status === 'connected' && handshake?.daemonVersion
      ? handshake.daemonVersion
      : '未连接';
  const protocolVersionText =
    connection.status === 'connected' && handshake?.protocolVersion
      ? handshake.protocolVersion
      : '—';

  const hasDesktopUpdate =
    isElectronRuntime &&
    Boolean(desktopUpdate) &&
    (desktopUpdate?.status === 'available' ||
      desktopUpdate?.status === 'downloading' ||
      desktopUpdate?.status === 'verifying' ||
      desktopUpdate?.status === 'downloaded' ||
      desktopUpdate?.status === 'blocked_busy' ||
      desktopUpdate?.status === 'installing');

  const showDesktopStatusRow =
    isElectronRuntime &&
    Boolean(desktopUpdate) &&
    (desktopUpdate?.status === 'available' ||
      desktopUpdate?.status === 'downloading' ||
      desktopUpdate?.status === 'verifying' ||
      desktopUpdate?.status === 'downloaded' ||
      desktopUpdate?.status === 'blocked_busy' ||
      desktopUpdate?.status === 'installing' ||
      desktopUpdate?.status === 'up-to-date' ||
      desktopUpdate?.status === 'error');

  const isDesktopManualOnly =
    Boolean(desktopUpdate) && desktopUpdate?.inAppSupported === false;
  const desktopBusyCount = Math.max(
    1,
    (desktopUpdate?.activeTurnCount ?? 0) + (desktopUpdate?.runningTaskCount ?? 0),
  );
  const manualBlockedHint = resolveDesktopManualHint(desktopUpdate?.blockedReason);
  const hasDesktopReleaseNotes = Boolean(
    hasDesktopUpdate && desktopUpdate?.releaseNotes?.trim(),
  );

  // 桌面端下载/校验阶段进度单调非减（0% 不伪造假进度，退出活跃期或换版本后重置）
  const isDesktopProgressActive =
    desktopUpdate?.status === 'downloading' || desktopUpdate?.status === 'verifying';
  const desktopProgressCycleKey = `${updateSnapshot?.desktopVersion ?? ''}->${desktopUpdate?.latestVersion ?? ''}`;
  let desktopDisplayProgress = 0;
  if (!isDesktopProgressActive) {
    desktopProgressPeakRef.current = { key: desktopProgressCycleKey, value: 0 };
  } else {
    const rawDesktopPct =
      desktopUpdate?.status === 'verifying'
        ? 100
        : clampPercentInt(desktopUpdate?.progressPercent);
    if (desktopProgressPeakRef.current.key !== desktopProgressCycleKey) {
      desktopProgressPeakRef.current = { key: desktopProgressCycleKey, value: rawDesktopPct };
    } else if (rawDesktopPct > desktopProgressPeakRef.current.value) {
      desktopProgressPeakRef.current.value = rawDesktopPct;
    }
    desktopDisplayProgress = desktopProgressPeakRef.current.value;
  }

  // 仅当检测到服务有更新、正在升级、忙碌确认或检查失败时，才多开一行跳出展示服务更新
  const isServiceBusyStage =
    serviceUpdate?.status === 'downloading' ||
    serviceUpdate?.status === 'verifying' ||
    serviceUpdate?.status === 'staging' ||
    serviceUpdate?.status === 'restarting';
  const showDaemonUpdateRow = Boolean(
    serviceUpdate &&
      (serviceUpdate.hasUpdate ||
        isServiceBusyStage ||
        serviceUpdate.status === 'blocked_busy' ||
        serviceUpdate.status === 'error'),
  );
  const showBundledDaemonRow = Boolean(
    isElectronRuntime &&
      (bundledDaemon?.syncStatus === 'optional_available' ||
        bundledDaemon?.syncStatus === 'blocked_busy') &&
      updater,
  );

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

  const handleApplyBundledDaemon = async () => {
    if (!updater || applyingBundled) {
      return;
    }
    setApplyingBundled(true);
    try {
      const next = await updater.applyBundledDaemonUpdate();
      setUpdateSnapshot(next);
      if (next.desktop.bundledDaemon?.syncStatus === 'forced_synced') {
        pushToast('已使用应用内置服务完成离线更新');
      }
    } catch {
      pushToast('离线更新本地服务未完成，请稍后重试');
    } finally {
      setApplyingBundled(false);
    }
  };

  const handleSelectChannel = async (nextChannel: UpdateChannel) => {
    if (!updater || switchingChannel || nextChannel === activeChannel) {
      return;
    }
    setSwitchingChannel(true);
    try {
      const next = await updater.setUpdateChannel(nextChannel);
      setUpdateSnapshot(next);
      const label =
        UPDATE_CHANNEL_OPTIONS.find((item) => item.value === nextChannel)?.label ?? nextChannel;
      pushToast(`已切换至「${label}」更新频道`);
    } catch {
      pushToast('切换更新频道未完成，请稍后重试');
    } finally {
      setSwitchingChannel(false);
    }
  };

  const handleCopyEnvSummary = () => {
    const summary = [
      `Verdor ${isElectronRuntime ? 'Desktop' : 'Web'} ${displayDesktopVer}`,
      `Channel: ${activeChannel}`,
      `Service: ${daemonVersionText}`,
      `Protocol: ${protocolVersionText}`,
    ].join('\n');
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard
        .writeText(summary)
        .then(() => {
          setCopiedEnv(true);
          pushToast('已复制环境摘要');
          window.setTimeout(() => setCopiedEnv(false), 1600);
        })
        .catch(() => {});
    }
  };

  return (
    <div data-slot="settings-section-about" className="flex flex-col gap-6 select-none">
      {/* 1. 品牌与桌面端更新（平时仅展示 Desktop；检测到服务有更新时按需在下方多开一行跳出） */}
      <section
        data-slot="settings-about-version-card"
        data-settings-row-id="settings-row-about-version"
        className={cn(
          'space-y-3 rounded-lg',
          focusRowId === 'settings-row-about-version' && 'settings-row-focus-pulse',
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-4 py-1">
          <div className="flex min-w-0 items-center gap-3.5">
            <div className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-primary/25 bg-primary/10">
              <VerdorBrandIcon size={26} label="幽篁" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="font-serif text-[20px] font-semibold italic tracking-[-0.02em] text-primary">
                  Verdor
                </span>
                <span className="text-[14.5px] font-semibold text-foreground">
                  {isElectronRuntime ? '幽篁桌面端' : '幽篁网页端'}
                </span>
                {isElectronRuntime ? (
                  <StatusMicroBadge
                    tone="muted"
                    data-slot="settings-about-desktop-version"
                    className="font-mono tabular select-text"
                  >
                    {displayDesktopVer}
                  </StatusMicroBadge>
                ) : null}
                {desktopUpdate?.status === 'available' ||
                desktopUpdate?.status === 'downloaded' ||
                desktopUpdate?.status === 'blocked_busy' ? (
                  <StatusMicroBadge tone="primary">有新版本</StatusMicroBadge>
                ) : desktopUpdate?.status === 'downloading' ||
                  desktopUpdate?.status === 'verifying' ||
                  desktopUpdate?.status === 'installing' ? (
                  <StatusMicroBadge tone="lapis">
                    {desktopUpdate.status === 'verifying'
                      ? '校验中'
                      : desktopUpdate.status === 'installing'
                        ? '准备重启'
                        : '下载中'}
                  </StatusMicroBadge>
                ) : desktopUpdate?.status === 'error' ? (
                  <StatusMicroBadge tone="amber">检查异常</StatusMicroBadge>
                ) : null}
              </div>
              <p className="mt-0.5 text-[12.5px] text-muted-foreground">
                隐于数字幽篁之中，以静谧之心破解代码繁局
              </p>
            </div>
          </div>

          {updater ? (
            <Button
              type="button"
              variant={hasDesktopUpdate ? 'outline' : 'default'}
              size="sm"
              disabled={checking || switchingChannel}
              data-slot="settings-about-check-update-btn"
              onClick={() => void updater.checkForUpdates()}
              className="h-8 gap-1.5 px-3 text-[12px]"
            >
              <RefreshCw
                className={checking ? 'size-3.5 animate-spin' : 'size-3.5'}
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <span>{checking ? '正在检查…' : '检查更新'}</span>
            </Button>
          ) : null}
        </div>

        {/* Desktop 更新动态行（发现新版本、下载/校验进度、已最新反馈或忙碌确认） */}
        {showDesktopStatusRow && desktopUpdate ? (
          <div
            data-slot="settings-about-update-status"
            className="space-y-2.5 border-l border-border/75 py-1.5 pl-4 text-[12.5px]"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2 text-foreground">
                  <span>
                    {desktopUpdate.status === 'up-to-date'
                      ? `当前桌面端已是最新版本（v${desktopUpdate.latestVersion}）`
                      : desktopUpdate.status === 'error'
                        ? '桌面端更新检查或下载未完成，请重试或前往下载页面获取'
                        : desktopUpdate.status === 'downloading'
                          ? `正在下载桌面端更新 v${desktopUpdate.latestVersion}（${desktopDisplayProgress}%）…`
                          : desktopUpdate.status === 'verifying'
                            ? '正在校验安装包安全性…'
                            : desktopUpdate.status === 'installing'
                              ? '正在准备重启并更新…'
                              : desktopUpdate.status === 'downloaded' ||
                                  desktopUpdate.status === 'blocked_busy'
                                ? `桌面端新版本 v${desktopUpdate.latestVersion} 已准备就绪`
                                : `发现桌面端新版本 v${desktopUpdate.latestVersion}${desktopUpdate.mandatory ? '（建议尽快升级）' : ''}`}
                  </span>
                </div>

                {hasDesktopReleaseNotes ? (
                  <div>
                    <button
                      type="button"
                      data-slot="settings-about-release-notes-btn"
                      onClick={() => setDesktopNotesOpen(true)}
                      className="-ml-1.5 inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[12px] font-medium text-primary tx-fast cursor-pointer hover:bg-primary/10"
                    >
                      <FileText className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                      <span>查看新版本更新说明</span>
                    </button>
                  </div>
                ) : null}

                {desktopUpdate.status === 'available' && isDesktopManualOnly ? (
                  <p
                    data-slot="settings-about-manual-guide"
                    className="text-[12px] leading-relaxed text-muted-foreground"
                  >
                    {manualBlockedHint}
                  </p>
                ) : null}
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {desktopUpdate.status === 'available' && updater ? (
                  <Button
                    type="button"
                    size="sm"
                    data-slot="settings-about-download-update-btn"
                    onClick={() => void updater.downloadDesktopUpdate()}
                    className="h-7 gap-1.5 px-2.5 text-[12px]"
                  >
                    {isDesktopManualOnly ? (
                      <>
                        <ExternalLink className="size-3" strokeWidth={1.75} />
                        <span>前往下载</span>
                      </>
                    ) : (
                      <>
                        <Download className="size-3" strokeWidth={1.75} />
                        <span>下载更新</span>
                      </>
                    )}
                  </Button>
                ) : desktopUpdate.status === 'error' && updater ? (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      data-slot="settings-about-retry-update-btn"
                      onClick={() => void updater.checkForUpdates()}
                      className="h-7 px-2.5 text-[12px]"
                    >
                      重试检查
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      data-slot="settings-about-fallback-download-btn"
                      onClick={() => void updater.downloadDesktopUpdate()}
                      className="h-7 gap-1 px-2 text-[12px]"
                    >
                      <ExternalLink className="size-3" strokeWidth={1.75} />
                      <span>前往下载</span>
                    </Button>
                  </>
                ) : (desktopUpdate.status === 'downloaded' ||
                    (desktopUpdate.status === 'blocked_busy' && dismissedDesktopBusy)) &&
                  updater ? (
                  <Button
                    type="button"
                    size="sm"
                    data-slot="settings-about-install-update-btn"
                    onClick={() => void updater.quitAndInstallUpdate()}
                    className="h-7 px-2.5 text-[12px]"
                  >
                    立即重启并更新
                  </Button>
                ) : null}
              </div>
            </div>

            {desktopUpdate.status === 'downloading' || desktopUpdate.status === 'verifying' ? (
              <div className="space-y-1.5">
                {desktopUpdate.status === 'verifying' ? (
                  <div className="flex items-center gap-1.5 text-[12px] text-foreground">
                    <Loader2 className="size-3 animate-spin text-primary" strokeWidth={1.75} />
                    <span>正在校验安装包安全性…</span>
                  </div>
                ) : null}
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    data-slot="settings-about-desktop-progress-bar"
                    className="h-full rounded-full bg-primary transition-[width] duration-200 ease-out"
                    style={{ width: `${desktopDisplayProgress}%` }}
                  />
                </div>
              </div>
            ) : null}

            {hasDesktopReleaseNotes ? (
              <ReleaseNotesDialog
                open={desktopNotesOpen}
                onOpenChange={setDesktopNotesOpen}
                title="幽篁桌面端更新说明"
                currentVersion={updateSnapshot?.desktopVersion}
                latestVersion={desktopUpdate.latestVersion}
                releaseNotes={desktopUpdate.releaseNotes}
                releaseUrl={desktopUpdate.releaseUrl}
                subtitle={desktopUpdate.mandatory ? '包含重要修复或安全更新，建议尽快升级' : undefined}
                primaryAction={
                  desktopUpdate.status === 'available' && updater ? (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => {
                        setDesktopNotesOpen(false);
                        void updater.downloadDesktopUpdate();
                      }}
                      className="h-7 gap-1.5 px-2.5 text-[12px]"
                    >
                      {isDesktopManualOnly ? (
                        <>
                          <ExternalLink className="size-3" strokeWidth={1.75} />
                          <span>前往下载</span>
                        </>
                      ) : (
                        <>
                          <Download className="size-3" strokeWidth={1.75} />
                          <span>下载更新</span>
                        </>
                      )}
                    </Button>
                  ) : (desktopUpdate.status === 'downloaded' ||
                      (desktopUpdate.status === 'blocked_busy' && dismissedDesktopBusy)) &&
                    updater ? (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => {
                        setDesktopNotesOpen(false);
                        void updater.quitAndInstallUpdate();
                      }}
                      className="h-7 px-2.5 text-[12px]"
                    >
                      立即重启并更新
                    </Button>
                  ) : undefined
                }
              />
            ) : null}

            {desktopUpdate.status === 'blocked_busy' && !dismissedDesktopBusy && updater ? (
              <div
                role="alertdialog"
                aria-label="确认立即重启并更新"
                data-slot="settings-about-desktop-busy-confirm"
                className="flex flex-wrap items-center justify-between gap-3 pt-1 text-[12px]"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2 text-foreground">
                  <AlertTriangle
                    className="size-3.5 shrink-0 text-primary"
                    strokeWidth={1.75}
                  />
                  <span>
                    当前有 {desktopBusyCount} 个对话正在进行，立即重启将中断这些本地对话
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    data-slot="settings-about-desktop-busy-later-btn"
                    onClick={() => setDismissedDesktopBusy(true)}
                    className="h-7 px-2.5 text-[12px]"
                  >
                    稍后重启
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    data-slot="settings-about-desktop-busy-force-btn"
                    onClick={() => void updater.quitAndInstallUpdate({ forceWhenBusy: true })}
                    className="h-7 px-2.5 text-[12px]"
                  >
                    仍然立即重启
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* 条件跳出：检测到后台服务有更新 / 正在升级 / 忙碌或异常时，才在下方多开一行显示 */}
        <SettingsConditionalSubRow
          open={showDaemonUpdateRow}
          dataSlot="settings-about-daemon-update-row"
          className="hover:bg-transparent"
        >
          <LinkedServiceUpdatePanel
            compact
            service={serviceUpdate}
            updater={updater}
            checking={checking}
            className="border-0 bg-transparent p-0"
          />
        </SettingsConditionalSubRow>

        {/* 条件跳出：随包内置了新版服务时，多开一行提供一键离线更新 */}
        <SettingsConditionalSubRow
          open={showBundledDaemonRow}
          dataSlot="settings-about-bundled-daemon-card"
        >
          {bundledDaemon ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 flex-1 items-center gap-2 text-[12.5px] text-foreground">
                <PackageCheck className="size-4 shrink-0 text-primary" strokeWidth={1.75} />
                <span>
                  应用内置了新版服务 v{bundledDaemon.version}，可一键离线更新
                </span>
              </div>
              <Button
                type="button"
                size="sm"
                disabled={applyingBundled}
                data-slot="settings-about-apply-bundled-daemon-btn"
                onClick={() => void handleApplyBundledDaemon()}
                className="h-7 shrink-0 gap-1.5 px-2.5 text-[12px]"
              >
                {applyingBundled ? (
                  <Loader2 className="size-3 animate-spin" strokeWidth={1.75} />
                ) : null}
                <span>{applyingBundled ? '正在更新…' : '一键离线更新'}</span>
              </Button>
            </div>
          ) : null}
        </SettingsConditionalSubRow>
      </section>

      {updater || canUseLocalRuntime ? <SettingsSectionDivider /> : null}

      {/* 2. 更新频道与本机服务运行方式（开放式标准设置行） */}
      {updater || canUseLocalRuntime ? (
        <SettingsGroupCard title="更新与服务" dataSlot="settings-about-preferences-card">
          {updater ? (
            <SettingsRow
              dataSlot="settings-about-update-channel"
              title="更新频道"
              description={activeChannelMeta.hint}
            >
              <SegmentedControl
                role="radiogroup"
                ariaLabel="更新频道"
                value={activeChannel}
                disabled={switchingChannel || checking}
                onChange={(next) => void handleSelectChannel(next)}
                options={UPDATE_CHANNEL_OPTIONS.map((opt) => ({
                  value: opt.value,
                  label: opt.label,
                  dataSlot: `settings-about-channel-${opt.value}`,
                }))}
              />
            </SettingsRow>
          ) : null}

          {canUseLocalRuntime ? (
            <>
              <SettingsRow
                rowId="settings-row-local-launch-mode"
                focused={focusRowId === 'settings-row-local-launch-mode'}
                dataSlot="settings-launch-mode"
                title="本机服务运行方式"
                description={activeLaunchModeMeta.description}
              >
                <SegmentedControl
                  role="radiogroup"
                  ariaLabel="本机服务运行方式"
                  value={localLaunchMode}
                  onChange={handleSelectLaunchMode}
                  options={LAUNCH_MODE_OPTIONS.map((opt) => ({
                    value: opt.value,
                    label: opt.label,
                    dataSlot: opt.dataSlot,
                  }))}
                />
              </SettingsRow>

              <SettingsConditionalSubRow
                open={Boolean(pendingSwitchMode)}
                dataSlot="settings-launch-mode-banner"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 text-[12.5px]">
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
              </SettingsConditionalSubRow>

              {switchError ? (
                <div
                  role="alert"
                  data-slot="settings-launch-mode-error"
                  className="space-y-2 border-l-2 border-destructive/60 py-1.5 pl-3.5 text-[12.5px] text-foreground"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-destructive">暂时无法切换本机运行方式</span>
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
            </>
          ) : null}
        </SettingsGroupCard>
      ) : null}

      <SettingsSectionDivider />

      {/* 3. 支持与诊断轻入口 */}
      <section
        data-slot="settings-diagnostics-hint-card"
        data-settings-row-id="settings-row-diagnostics-hint"
        className={cn(
          'space-y-2 rounded-lg',
          focusRowId === 'settings-row-diagnostics-hint' && 'settings-row-focus-pulse',
        )}
      >
        <h2 className="text-[15.5px] font-semibold leading-6 tracking-[-0.015em] text-foreground">
          支持与诊断
        </h2>
        <div className="flex flex-col">
          <button
            type="button"
            data-slot="settings-open-diagnostics-btn"
            onClick={() => setDiagnosticsModalOpen(true)}
            className="-mx-3 flex min-h-[48px] items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left tx-fast cursor-pointer hover:bg-accent/40"
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <Activity className="size-4 shrink-0 text-primary" strokeWidth={1.75} />
              <span className="truncate text-[13.5px] font-medium text-foreground">
                系统诊断与连接自检
              </span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
          </button>

          <button
            type="button"
            data-slot="settings-export-logs-btn"
            data-settings-row-id="settings-row-export-logs"
            onClick={() => setExportLogsModalOpen(true)}
            className={cn(
              '-mx-3 flex min-h-[48px] items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left tx-fast cursor-pointer hover:bg-accent/40',
              focusRowId === 'settings-row-export-logs' && 'settings-row-focus-pulse',
            )}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <Download className="size-4 shrink-0 text-primary" strokeWidth={1.75} />
              <span className="min-w-0">
                <span className="block truncate text-[13.5px] font-medium text-foreground">
                  导出诊断日志
                </span>
                <span className="mt-0.5 block truncate text-[12px] text-muted-foreground">
                  打包脱敏后的应用与服务运行日志，便于排查问题
                </span>
              </span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
          </button>

          <button
            type="button"
            data-slot="settings-copy-env-btn"
            onClick={handleCopyEnvSummary}
            className="-mx-3 flex min-h-[48px] items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left tx-fast cursor-pointer hover:bg-accent/40"
          >
            <span className="flex min-w-0 items-center gap-2.5">
              {copiedEnv ? (
                <Check className="size-4 shrink-0 text-primary" strokeWidth={2} />
              ) : (
                <Copy className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
              )}
              <span className="truncate text-[13.5px] font-medium text-foreground">
                {copiedEnv ? '已复制环境摘要' : '复制环境摘要'}
              </span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
          </button>

          <button
            type="button"
            data-slot="settings-jump-shortcuts-btn"
            onClick={() => setSettingsSection('shortcuts')}
            className="-mx-3 flex min-h-[48px] items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left tx-fast cursor-pointer hover:bg-accent/40"
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <Keyboard className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
              <span className="truncate text-[13.5px] font-medium text-foreground">自定义快捷键</span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
          </button>
        </div>
      </section>
    </div>
  );
};
ShortcutsAboutSection.displayName = 'ShortcutsAboutSection';

// ==============================
// 私有手动下载提示映射辅助
// ==============================

function resolveDesktopManualHint(blockedReason?: string): string {
  switch (blockedReason) {
    case 'mac_translocated':
    case 'mac_volume_readonly':
      return '请先将幽篁移入「应用程序」文件夹后再使用应用内更新';
    case 'install_dir_not_writable':
      return '当前安装目录暂不支持写入，请前往下载页面手动更新';
    case 'linux_not_appimage':
      return '当前安装方式不支持应用内替换，请前往下载页面手动更新';
    case 'dev_unpackaged':
    case 'disabled_by_env':
      return '当前运行环境暂不支持应用内更新，请前往下载页面手动获取';
    default:
      return '当前版本暂未提供应用内安装包，请前往下载页面手动更新';
  }
}
