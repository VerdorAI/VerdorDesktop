/**
 * `[Renderer]` 设置悬浮大卡片「关于与更新」定制独立分区。
 *
 * @remarks
 * 快捷键已拆分为独立可编辑分页 {@link ShortcutsSection}，本分区专注于品牌身份、更新频道、
 * 桌面端与已连设备服务双栖升级闭环，以及 L3 系统诊断轻入口：
 * 1. `settings-row-about-version`：书斋竹影品牌 Hero 卡（`Verdor` 衬线字标、版本与平台微标、
 *    一键检查更新与嵌入式更新频道切换条）；
 * 2. 双轨更新卡片：左卡呈现桌面端应用版本与安装包更新态，右卡承载 {@link LinkedServiceUpdatePanel}
 *    与已连设备服务/通信协议实时版本；
 * 3. `settings-row-diagnostics-hint`：底部三格静谧工具条（系统诊断与连接自检、复制环境摘要、快捷键入口）。
 */

import * as React from 'react';
import {
  Activity,
  Check,
  ChevronRight,
  Copy,
  Download,
  Keyboard,
  Monitor,
  RefreshCw,
  Server,
} from 'lucide-react';
import type { DesktopUpdaterSnapshot, UpdateChannel } from '@shared/contracts/desktop-api';
import { VerdorBrandIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { LinkedServiceUpdatePanel } from '../components/LinkedServiceUpdatePanel';

// ==============================
// 导出属性契约与更新频道常量
// ==============================

/** {@link ShortcutsAboutSection} 组件输入属性。 */
export interface ShortcutsAboutSectionProps {
  /** 可选：来自跨分组搜索或外部入口的定位聚焦行标识。 */
  readonly focusRowId?: string | null;
}

const DESKTOP_APP_VERSION = 'v0.1.0';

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

// ==============================
// 导出关于与更新独立分区组件
// ==============================

/**
 * `[Renderer]` 设置大卡片「关于与更新」定制独立分区。
 */
export const ShortcutsAboutSection: React.FC<ShortcutsAboutSectionProps> = ({ focusRowId }) => {
  const handshake = useConnectionStore((s) => s.connection.handshake);
  const connectionStatus = useConnectionStore((s) => s.connection.status);
  const activeDeviceHostLabel = handshake?.hostname?.trim() || null;
  const setDiagnosticsModalOpen = useUiStore((s) => s.setDiagnosticsModalOpen);
  const setSettingsSection = useUiStore((s) => s.setSettingsSection);
  const pushToast = useUiStore((s) => s.pushToast);

  const [updateSnapshot, setUpdateSnapshot] = React.useState<DesktopUpdaterSnapshot | null>(null);
  const [switchingChannel, setSwitchingChannel] = React.useState(false);
  const [copiedEnv, setCopiedEnv] = React.useState(false);

  const capabilities = getPlatformCapabilities();
  const isElectronRuntime = capabilities.runtime === 'electron';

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

  const displayDesktopVer = updateSnapshot?.desktopVersion
    ? `v${updateSnapshot.desktopVersion}`
    : DESKTOP_APP_VERSION;
  const checking = Boolean(updateSnapshot?.checking);
  const activeChannel: UpdateChannel = updateSnapshot?.channel ?? 'stable';
  const desktopUpdate = updateSnapshot?.desktop;
  const serviceUpdate = updateSnapshot?.service ?? null;
  const activeChannelMeta =
    UPDATE_CHANNEL_OPTIONS.find((item) => item.value === activeChannel) ??
    UPDATE_CHANNEL_OPTIONS[0]!;

  const daemonVersionText =
    connectionStatus === 'connected' && handshake?.daemonVersion
      ? handshake.daemonVersion
      : '未连接';
  const protocolVersionText =
    connectionStatus === 'connected' && handshake?.protocolVersion
      ? handshake.protocolVersion
      : '—';

  const hasDesktopUpdate =
    isElectronRuntime &&
    desktopUpdate &&
    (desktopUpdate.status === 'available' ||
      desktopUpdate.status === 'downloading' ||
      desktopUpdate.status === 'downloaded');

  const hasServiceUpdate = Boolean(serviceUpdate?.hasUpdate);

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
    <div data-slot="settings-section-about" className="space-y-4 select-none">
      {/* 1. 书斋竹影品牌与更新频道 Hero 卡片 */}
      <section
        data-slot="settings-about-version-card"
        data-settings-row-id="settings-row-about-version"
        className={cn(
          'relative overflow-hidden rounded-xl border border-border bg-card shadow-2xs',
          focusRowId === 'settings-row-about-version' && 'settings-row-focus-pulse',
        )}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-[radial-gradient(62%_120%_at_16%_0%,color-mix(in_srgb,var(--primary)_11%,transparent)_0%,transparent_72%)]"
        />

        <div className="relative flex flex-wrap items-center justify-between gap-4 px-5 py-5">
          <div className="flex min-w-0 items-center gap-3.5">
            <div className="flex size-12 shrink-0 items-center justify-center rounded-lg border border-primary/25 bg-primary/10">
              <VerdorBrandIcon size={28} label="幽篁" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="font-serif text-[21px] font-semibold italic tracking-[-0.02em] text-primary">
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
              </div>
              <p className="mt-1 text-[12px] text-muted-foreground">
                隐于数字幽篁之中，以静谧之心破解代码繁局
              </p>
            </div>
          </div>

          {updater ? (
            <Button
              type="button"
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

        {/* 嵌入式更新频道底条 */}
        {updater ? (
          <div
            data-slot="settings-about-update-channel"
            className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-[var(--sidebar)] px-5 py-3"
          >
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-[12px] font-medium text-foreground">更新频道</span>
              <div
                role="radiogroup"
                aria-label="更新频道"
                className="inline-flex items-center gap-0.5 rounded-lg bg-muted p-0.5"
              >
                {UPDATE_CHANNEL_OPTIONS.map((opt) => {
                  const selected = activeChannel === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={switchingChannel || checking}
                      data-slot={`settings-about-channel-${opt.value}`}
                      onClick={() => void handleSelectChannel(opt.value)}
                      className={cn(
                        'rounded-md px-2.5 py-1 text-[11.5px] font-medium tx-fast cursor-pointer',
                        selected
                          ? 'bg-card text-foreground shadow-2xs ring-1 ring-border/70'
                          : 'text-muted-foreground hover:text-foreground',
                        (switchingChannel || checking) && 'opacity-70',
                      )}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
            <span className="text-[11.5px] text-muted-foreground">{activeChannelMeta.hint}</span>
          </div>
        ) : null}
      </section>

      {/* 2. 双栖更新轨道卡（桌面端应用 × 已连设备服务并列） */}
      <div className="grid gap-3 md:grid-cols-2">
        {/* 左卡：桌面端 / 网页端应用 */}
        <section
          className={cn(
            'relative flex flex-col gap-3 rounded-lg border bg-card p-4 shadow-2xs',
            hasDesktopUpdate ? 'border-primary/45' : 'border-border',
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-foreground">
              <Monitor className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
              <span>{isElectronRuntime ? '桌面端应用' : '网页端运行时'}</span>
            </span>
            {desktopUpdate?.status === 'available' || desktopUpdate?.status === 'downloaded' ? (
              <StatusMicroBadge tone="primary">有新版本</StatusMicroBadge>
            ) : desktopUpdate?.status === 'downloading' ? (
              <StatusMicroBadge tone="lapis">下载中</StatusMicroBadge>
            ) : desktopUpdate?.status === 'error' ? (
              <StatusMicroBadge tone="amber">检查异常</StatusMicroBadge>
            ) : (
              <StatusMicroBadge tone="primary">已是最新</StatusMicroBadge>
            )}
          </div>

          <div className="flex flex-wrap items-baseline gap-2">
            <span className="font-mono text-[18px] font-semibold tracking-[-0.02em] text-foreground tabular select-text">
              {displayDesktopVer}
            </span>
            {hasDesktopUpdate && desktopUpdate?.latestVersion ? (
              <>
                <span className="text-[12px] text-muted-foreground">→</span>
                <span className="font-mono text-[14.5px] font-semibold text-primary tabular select-text">
                  v{desktopUpdate.latestVersion}
                </span>
              </>
            ) : null}
          </div>

          {isElectronRuntime &&
          desktopUpdate &&
          (desktopUpdate.status === 'available' ||
            desktopUpdate.status === 'downloading' ||
            desktopUpdate.status === 'downloaded' ||
            desktopUpdate.status === 'up-to-date' ||
            desktopUpdate.status === 'error') ? (
            <div
              data-slot="settings-about-update-status"
              className="mt-auto space-y-2 border-t border-border pt-2.5 text-[12px]"
            >
              <div className="text-muted-foreground">
                {desktopUpdate.status === 'up-to-date'
                  ? `当前桌面端已是最新版本（v${desktopUpdate.latestVersion}）`
                  : desktopUpdate.status === 'error'
                    ? '暂未获取到更新信息，请检查网络连通性后重试'
                    : desktopUpdate.status === 'downloading'
                      ? `正在下载新版本 v${desktopUpdate.latestVersion}（${desktopUpdate.progressPercent}%）`
                      : desktopUpdate.status === 'downloaded'
                        ? `新版本 v${desktopUpdate.latestVersion} 已就绪，重启应用即可生效`
                        : `发现新版本 v${desktopUpdate.latestVersion}${desktopUpdate.mandatory ? '（建议尽快升级）' : ''}`}
              </div>

              {desktopUpdate.status === 'downloading' ? (
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary transition-[width] duration-200"
                    style={{ width: `${Math.min(100, Math.max(4, desktopUpdate.progressPercent))}%` }}
                  />
                </div>
              ) : null}

              <div className="flex items-center justify-end gap-1.5">
                {desktopUpdate.status === 'available' && updater ? (
                  <Button
                    type="button"
                    size="sm"
                    data-slot="settings-about-download-update-btn"
                    onClick={() => void updater.downloadDesktopUpdate()}
                    className="h-7 gap-1.5 px-2.5 text-[11.5px]"
                  >
                    <Download className="size-3" strokeWidth={1.75} />
                    <span>获取更新</span>
                  </Button>
                ) : desktopUpdate.status === 'error' && updater ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-slot="settings-about-retry-update-btn"
                    onClick={() => void updater.checkForUpdates()}
                    className="h-7 px-2.5 text-[11.5px]"
                  >
                    重试检查
                  </Button>
                ) : desktopUpdate.status === 'downloaded' && updater ? (
                  <Button
                    type="button"
                    size="sm"
                    data-slot="settings-about-install-update-btn"
                    onClick={() => void updater.quitAndInstallUpdate()}
                    className="h-7 px-2.5 text-[11.5px]"
                  >
                    重启并安装
                  </Button>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="mt-auto border-t border-border pt-2.5 text-[11.5px] text-muted-foreground">
              仅在发现新版本时提醒告知，不会未经确认自动重启
            </div>
          )}
        </section>

        {/* 右卡：已连设备服务版本与升级闭环 */}
        <section
          className={cn(
            'relative flex flex-col gap-3 rounded-lg border bg-card p-4 shadow-2xs',
            hasServiceUpdate ? 'border-primary/45' : 'border-border',
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex min-w-0 items-center gap-2 text-[13px] font-semibold text-foreground">
              <Server className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} />
              <span className="truncate">
                {activeDeviceHostLabel ? `已连设备 · ${activeDeviceHostLabel}` : '已连设备服务'}
              </span>
            </span>
            {hasServiceUpdate ? (
              <StatusMicroBadge tone="primary">有新版本</StatusMicroBadge>
            ) : connectionStatus === 'connected' ? (
              <StatusMicroBadge tone="primary">运行中</StatusMicroBadge>
            ) : (
              <StatusMicroBadge tone="muted">未连接</StatusMicroBadge>
            )}
          </div>

          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span
              data-slot="settings-about-daemon-version"
              className="font-mono text-[18px] font-semibold tracking-[-0.02em] text-foreground tabular select-text"
            >
              {daemonVersionText}
            </span>
            <span className="inline-flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
              <span>协议</span>
              <span
                data-slot="settings-about-protocol-version"
                className="font-mono font-medium text-foreground tabular select-text"
              >
                {protocolVersionText}
              </span>
            </span>
          </div>

          {serviceUpdate ? (
            <LinkedServiceUpdatePanel
              service={serviceUpdate}
              updater={updater}
              checking={checking}
              className="mt-auto"
            />
          ) : (
            <div className="mt-auto border-t border-border pt-2.5 text-[11.5px] text-muted-foreground">
              已连设备服务版本随活跃节点连接状态实时同步
            </div>
          )}
        </section>
      </div>

      {/* 3. 底部三格静谧工具条 */}
      <div
        data-slot="settings-diagnostics-hint-card"
        data-settings-row-id="settings-row-diagnostics-hint"
        className={cn(
          'grid gap-2.5 sm:grid-cols-3',
          focusRowId === 'settings-row-diagnostics-hint' && 'settings-row-focus-pulse rounded-lg',
        )}
      >
        <button
          type="button"
          data-slot="settings-open-diagnostics-btn"
          onClick={() => setDiagnosticsModalOpen(true)}
          className="flex items-center justify-between gap-2 rounded-lg border border-border bg-card px-3.5 py-2.5 text-left tx-fast cursor-pointer hover:border-input hover:bg-accent/60"
        >
          <span className="flex min-w-0 items-center gap-2">
            <Activity className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} />
            <span className="truncate text-[12px] font-medium text-foreground">
              系统诊断与连接自检
            </span>
          </span>
          <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
        </button>

        <button
          type="button"
          data-slot="settings-copy-env-btn"
          onClick={handleCopyEnvSummary}
          className="flex items-center justify-between gap-2 rounded-lg border border-border bg-card px-3.5 py-2.5 text-left tx-fast cursor-pointer hover:border-input hover:bg-accent/60"
        >
          <span className="flex min-w-0 items-center gap-2">
            {copiedEnv ? (
              <Check className="size-3.5 shrink-0 text-primary" strokeWidth={2} />
            ) : (
              <Copy className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
            )}
            <span className="truncate text-[12px] font-medium text-foreground">
              {copiedEnv ? '已复制环境摘要' : '复制环境摘要'}
            </span>
          </span>
          <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
        </button>

        <button
          type="button"
          data-slot="settings-jump-shortcuts-btn"
          onClick={() => setSettingsSection('shortcuts')}
          className="flex items-center justify-between gap-2 rounded-lg border border-border bg-card px-3.5 py-2.5 text-left tx-fast cursor-pointer hover:border-input hover:bg-accent/60"
        >
          <span className="flex min-w-0 items-center gap-2">
            <Keyboard className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
            <span className="truncate text-[12px] font-medium text-foreground">自定义快捷键</span>
          </span>
          <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
        </button>
      </div>
    </div>
  );
};
ShortcutsAboutSection.displayName = 'ShortcutsAboutSection';
