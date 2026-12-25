/**
 * `[Renderer]` 已连设备服务版本检查、分拓扑升级、忙碌确认与宿主机指引统一面板。
 *
 * @remarks
 * 严守 `spec/0007`（L0–L2 零工程黑话、自然中文表达）与 `spec/0008`（100% 语义 Token、
 * 零 `transition-all`、零入场 `ease-in`、仅可复制命令与详情区显式 `select-text`）。
 * 覆盖全部连接模式（本机随应用、本机后台常驻、远端节点与纯网页端），绝不隐藏任何已连节点的新版本提示。
 */

import * as React from 'react';
import { presentError } from '@/lib/presentError';
import {
  AlertTriangle,
  ArrowUpCircle,
  Check,
  Copy,
  FileText,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { clampPercentInt } from '@shared/contracts/apis/updater';
import type {
  DesktopUpdaterBridge,
  LinkedServiceUpdateInfo,
} from '@shared/contracts/desktop-api';
import { Button } from '@/components/ui/button';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { ReleaseNotesDialog } from './ReleaseNotesDialog';
import type { SettingsTranslateFn } from './modelProviderUtils';

// ==============================
// 导出属性契约与组件实现
// ==============================

/** {@link LinkedServiceUpdatePanel} 输入属性。 */
export interface LinkedServiceUpdatePanelProps {
  /** 已连设备服务的更新检测与升级状态摘要。 */
  readonly service: LinkedServiceUpdateInfo | null;
  /** 当前宿主更新桥接（Electron 或纯网页端）。 */
  readonly updater?: DesktopUpdaterBridge;
  /** 可选目标设备 ID（多设备并行池下定向触发该设备服务更新/重检）。 */
  readonly targetNodeId?: string | null;
  /** 是否正在执行联合检查。 */
  readonly checking?: boolean;
  /** 紧凑展示模式（用于「设备与连接」活跃设备条下方）。 */
  readonly compact?: boolean;
  /** 附加到外层容器的样式类名。 */
  readonly className?: string;
}

/**
 * `[Renderer]` 统一展示已连设备服务版本更新状态、升级操作按钮、忙碌确认与宿主机指引。
 */
export const LinkedServiceUpdatePanel: React.FC<LinkedServiceUpdatePanelProps> = ({
  service,
  updater,
  targetNodeId,
  checking = false,
  compact = false,
  className,
}) => {
  const { t } = useAppTranslation('settings');
  const [copiedKey, setCopiedKey] = React.useState<'cmd' | 'err' | null>(null);
  const [dismissedBusyPrompt, setDismissedBusyPrompt] = React.useState(false);
  const [notesOpen, setNotesOpen] = React.useState(false);
  const progressPeakRef = React.useRef<{ key: string; value: number }>({ key: '', value: 0 });

  React.useEffect(() => {
    if (service?.status === 'blocked_busy') {
      setDismissedBusyPrompt(false);
    }
  }, [service?.status, service?.activeTurnCount, service?.runningTaskCount]);

  if (!service) {
    return null;
  }

  const isBusyStage =
    service.status === 'downloading' ||
    service.status === 'verifying' ||
    service.status === 'staging' ||
    service.status === 'restarting';

  // 同一次活跃更新周期内保持进度单调非减，退出活跃期或目标版本变化时清零
  const progressCycleKey = `${service.currentVersion}->${service.latestVersion}`;
  let displayProgress = 0;
  if (!isBusyStage) {
    progressPeakRef.current = { key: progressCycleKey, value: 0 };
  } else {
    const rawPct =
      service.status === 'restarting' ? 100 : clampPercentInt(service.progressPercent);
    if (progressPeakRef.current.key !== progressCycleKey) {
      progressPeakRef.current = { key: progressCycleKey, value: rawPct };
    } else if (rawPct > progressPeakRef.current.value) {
      progressPeakRef.current.value = rawPct;
    }
    displayProgress = progressPeakRef.current.value;
  }

  const canTriggerUpdate =
    Boolean(updater) &&
    (service.updateStrategy === 'desktop_managed_ephemeral' ||
      service.updateStrategy === 'daemon_rpc');

  const showInCompact =
    service.hasUpdate ||
    isBusyStage ||
    service.status === 'blocked_busy' ||
    service.status === 'error';

  if (compact && !showInCompact) {
    return null;
  }

  const busyCount = Math.max(1, (service.activeTurnCount || 0) + (service.runningTaskCount || 0));
  const manualGuide = resolveManualUpgradeGuide(service, t);

  const handleCopyText = (text: string, key: 'cmd' | 'err') => {
    if (typeof navigator === 'undefined' || !navigator.clipboard) {
      return;
    }
    void navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopiedKey(key);
        window.setTimeout(() => setCopiedKey(null), 1800);
      })
      .catch(() => {});
  };

  const progressStageText =
    service.status === 'downloading'
      ? t('components.updatePanel.progressDownloading', {
          version: service.latestVersion,
          percent: displayProgress,
        })
      : service.status === 'verifying'
        ? t('components.updatePanel.progressVerifying', { version: service.latestVersion })
        : service.status === 'staging'
          ? t('components.updatePanel.progressStaging', { version: service.latestVersion })
          : t('components.updatePanel.progressRestarting', { version: service.latestVersion });

  return (
    <div
      data-slot="linked-service-update-panel"
      className={cn(
        'space-y-3 rounded-lg border border-border bg-muted/35 px-3.5 py-3 text-[12.5px]',
        className,
      )}
    >
      {/* 头部摘要与操作按钮 */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-foreground">
              {t('components.updatePanel.title')}
            </span>
            <span
              data-slot="linked-service-current-version"
              className="rounded-sm bg-card px-1.5 py-0.5 font-mono text-[11px] tabular text-foreground"
            >
              v{service.currentVersion}
            </span>
            {service.hasUpdate && !isBusyStage ? (
              <span
                data-slot="linked-service-update-badge"
                className="rounded-sm bg-emphasis/12 px-1.5 py-0.5 text-[11px] font-medium text-emphasis"
              >
                {service.mandatory
                  ? t('components.updatePanel.newVersionMandatory', {
                      version: service.latestVersion,
                    })
                  : t('components.updatePanel.newVersion', { version: service.latestVersion })}
              </span>
            ) : service.status === 'up-to-date' ? (
              <span className="text-[11.5px] text-muted-foreground">
                {t('components.updatePanel.upToDate')}
              </span>
            ) : null}
          </div>

          {service.os || service.arch ? (
            <div className="text-[11.5px] text-muted-foreground">
              {t('components.updatePanel.targetEnv', {
                env: [service.os, service.arch].filter(Boolean).join(' / '),
              })}
            </div>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {canTriggerUpdate && service.hasUpdate && !isBusyStage && service.status !== 'blocked_busy' ? (
            <Button
              type="button"
              size="sm"
              data-slot="linked-service-update-btn"
              onClick={() =>
                void updater?.updateLinkedService(
                  targetNodeId ? { targetNodeId } : undefined,
                )
              }
              className="h-7 gap-1.5 px-2.5 text-[12px]"
            >
              <ArrowUpCircle className="size-3.5" strokeWidth={1.75} />
              <span>
                {service.updateStrategy === 'desktop_managed_ephemeral'
                  ? t('components.updatePanel.updateService')
                  : t('components.updatePanel.updateAndRestartService')}
              </span>
            </Button>
          ) : null}

          {!compact && updater && !isBusyStage && !service.hasUpdate && service.status !== 'checking' ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={checking}
              data-slot="linked-service-recheck-btn"
              onClick={() =>
                void updater.checkForUpdates(targetNodeId ? { targetNodeId } : undefined)
              }
              className="h-7 gap-1 px-2 text-[12px] text-muted-foreground hover:text-foreground"
            >
              <RefreshCw
                className={checking ? 'size-3 animate-spin' : 'size-3'}
                strokeWidth={1.75}
              />
              <span>{t('components.updatePanel.recheck')}</span>
            </Button>
          ) : null}
        </div>
      </div>

      {/* 流式下载 / 校验 / 替换 / 重启进度条（严格单调推进，0% 不伪造初始假进度） */}
      {isBusyStage ? (
        <div data-slot="linked-service-progress" className="space-y-1.5">
          <div className="flex items-center gap-2 text-[12px] text-foreground">
            <Loader2 className="size-3.5 shrink-0 animate-spin text-emphasis" strokeWidth={1.75} />
            <span>{progressStageText}</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              data-slot="linked-service-progress-bar"
              className="h-full rounded-full bg-primary transition-[width] duration-200 ease-out"
              style={{ width: `${displayProgress}%` }}
            />
          </div>
        </div>
      ) : null}

      {/* 活跃任务守卫温和确认条（blocked_busy） */}
      {service.status === 'blocked_busy' && !dismissedBusyPrompt ? (
        <div
          role="alertdialog"
          aria-label={t('components.updatePanel.busyConfirmAria')}
          data-slot="linked-service-busy-confirm"
          className="space-y-2.5 rounded-lg border border-emphasis/35 bg-card px-3.5 py-3 text-[12.5px]"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle
              className="mt-0.5 size-4 shrink-0 text-emphasis"
              strokeWidth={1.75}
            />
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="font-medium text-foreground">
                {t('components.updatePanel.busyConfirmTitle', { count: busyCount })}
              </div>
              <div className="text-[12px] text-muted-foreground">
                {t('components.updatePanel.busyConfirmDesc')}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-slot="linked-service-busy-cancel-btn"
              onClick={() => setDismissedBusyPrompt(true)}
              className="h-7 px-2.5 text-[12px]"
            >
              {t('components.updatePanel.busyLater')}
            </Button>
            <Button
              type="button"
              size="sm"
              data-slot="linked-service-busy-force-btn"
              onClick={() =>
                void updater?.updateLinkedService({
                  forceWhenBusy: true,
                  ...(targetNodeId ? { targetNodeId } : {}),
                })
              }
              className="h-7 px-2.5 text-[12px]"
            >
              {t('components.updatePanel.busyForceNow')}
            </Button>
          </div>
        </div>
      ) : null}

      {/* 发行说明入口：点击弹出统一 Markdown 渲染模态框 */}
      {service.hasUpdate && service.releaseNotes.trim() ? (
        <>
          <div>
            <button
              type="button"
              data-slot="linked-service-release-notes-btn"
              onClick={() => setNotesOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[12px] font-medium text-emphasis tx-fast cursor-pointer hover:bg-emphasis/10"
            >
              <FileText className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              <span>{t('components.updatePanel.viewReleaseNotes')}</span>
            </button>
          </div>
          <ReleaseNotesDialog
            open={notesOpen}
            onOpenChange={setNotesOpen}
            title={t('components.updatePanel.releaseNotesTitle')}
            currentVersion={service.currentVersion}
            latestVersion={service.latestVersion}
            releaseNotes={service.releaseNotes}
            releaseUrl={service.releaseUrl}
            subtitle={
              service.os || service.arch
                ? t('components.updatePanel.targetEnv', {
                    env: [service.os, service.arch].filter(Boolean).join(' / '),
                  })
                : undefined
            }
            primaryAction={
              canTriggerUpdate && !isBusyStage && service.status !== 'blocked_busy' ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    setNotesOpen(false);
                    void updater?.updateLinkedService(
                      targetNodeId ? { targetNodeId } : undefined,
                    );
                  }}
                  className="h-7 gap-1.5 px-2.5 text-[12px]"
                >
                  <ArrowUpCircle className="size-3.5" strokeWidth={1.75} />
                  <span>
                    {service.updateStrategy === 'desktop_managed_ephemeral'
                      ? t('components.updatePanel.updateService')
                      : t('components.updatePanel.updateAndRestartService')}
                  </span>
                </Button>
              ) : undefined
            }
          />
        </>
      ) : null}

      {/* 未授权远端或只读托管节点指引 + 一键复制宿主机升级命令 + L3 折叠排障说明 */}
      {service.hasUpdate && service.updateStrategy === 'external_guide' && !isBusyStage ? (
        <div
          data-slot="linked-service-external-guide"
          className="space-y-2 rounded-lg border border-border bg-card/80 px-3 py-2.5 text-[12px]"
        >
          <p className="leading-relaxed text-muted-foreground">{manualGuide.summary}</p>
          {manualGuide.command ? (
            <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-background/80 px-2.5 py-1.5">
              <code
                data-slot="linked-service-upgrade-command"
                className="min-w-0 flex-1 select-text truncate font-mono text-[11.5px] text-foreground"
              >
                {manualGuide.command}
              </code>
              <button
                type="button"
                data-slot="linked-service-copy-cmd-btn"
                onClick={() => handleCopyText(manualGuide.command, 'cmd')}
                className="inline-flex shrink-0 items-center gap-1 rounded-sm border border-border bg-card px-2 py-0.5 text-[11px] text-foreground tx-fast cursor-pointer hover:bg-accent"
              >
                {copiedKey === 'cmd' ? (
                  <>
                    <Check className="size-3 text-emphasis" strokeWidth={1.75} />
                    <span>{t('components.updatePanel.copied')}</span>
                  </>
                ) : (
                  <>
                    <Copy className="size-3" strokeWidth={1.75} />
                    <span>{t('components.updatePanel.copyCommand')}</span>
                  </>
                )}
              </button>
            </div>
          ) : null}

          {manualGuide.l3Detail ? (
            <details className="text-[11.5px] text-muted-foreground">
              <summary className="cursor-pointer hover:text-foreground">
                {manualGuide.l3Summary}
              </summary>
              <div className="mt-1.5 select-text rounded-md border border-border bg-background/70 p-2 font-mono text-[11px] leading-relaxed text-muted-foreground">
                {manualGuide.l3Detail}
              </div>
            </details>
          ) : null}
        </div>
      ) : null}

      {/* 三段式异常反馈：自然结果 + 恢复动作 + 默认折叠详情 */}
      {service.status === 'error' ? (
        <div
          role="alert"
          data-slot="linked-service-error"
          className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2.5 text-[12px]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-destructive">
              {t('components.updatePanel.errorTitle')}
            </span>
            {updater ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  void updater.checkForUpdates(targetNodeId ? { targetNodeId } : undefined)
                }
                className="h-7 px-2.5 text-[11.5px]"
              >
                {t('components.updatePanel.retryCheck')}
              </Button>
            ) : null}
          </div>
          {service.error ? (
            <details className="text-[11.5px] text-muted-foreground">
              <summary className="cursor-pointer hover:text-foreground">
                {t('components.updatePanel.viewDetails')}
              </summary>
              <div className="mt-1.5 space-y-1.5 rounded-md border border-border bg-background/80 p-2">
                <pre className="max-h-24 select-all overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] text-muted-foreground">
                  {presentError(service.error).message}
                </pre>
                <button
                  type="button"
                  onClick={() => handleCopyText(service.error, 'err')}
                  className="inline-flex items-center gap-1 rounded-sm border border-border bg-card px-2 py-0.5 text-[11px] text-foreground tx-fast cursor-pointer hover:bg-accent"
                >
                  {copiedKey === 'err' ? (
                    <>
                      <Check className="size-3 text-emphasis" strokeWidth={1.75} />
                      <span>{t('components.updatePanel.copiedDetails')}</span>
                    </>
                  ) : (
                    <>
                      <Copy className="size-3" strokeWidth={1.75} />
                      <span>{t('components.updatePanel.copyDetails')}</span>
                    </>
                  )}
                </button>
              </div>
            </details>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
LinkedServiceUpdatePanel.displayName = 'LinkedServiceUpdatePanel';

// ==============================
// 私有宿主机升级指引文案映射
// ==============================

interface ManualUpgradeGuide {
  readonly summary: string;
  readonly command: string;
  readonly l3Summary: string;
  readonly l3Detail: string;
}

function resolveManualUpgradeGuide(
  service: LinkedServiceUpdateInfo,
  t: SettingsTranslateFn,
): ManualUpgradeGuide {
  if (service.installKind === 'container') {
    return {
      summary: t('components.updatePanel.guides.containerSummary'),
      command: 'docker compose pull && docker compose up -d',
      l3Summary: t('components.updatePanel.guides.envInfoSummary'),
      l3Detail: t('components.updatePanel.guides.containerDetail'),
    };
  }
  if (service.installKind === 'package_managed') {
    const isDarwin = service.os.trim().toLowerCase() === 'darwin';
    return {
      summary: isDarwin
        ? t('components.updatePanel.guides.pkgDarwinSummary')
        : t('components.updatePanel.guides.pkgOtherSummary'),
      command: isDarwin ? 'brew upgrade verdor' : '',
      l3Summary: t('components.updatePanel.guides.envInfoSummary'),
      l3Detail: t('components.updatePanel.guides.pkgDetail', {
        reason: service.blockedReason || 'package_manager_managed',
      }),
    };
  }
  if (!service.isExternalNode && service.updateStrategy === 'external_guide') {
    return {
      summary: t('components.updatePanel.guides.customLocalSummary'),
      command: '',
      l3Summary: service.blockedReason ? t('components.updatePanel.guides.blockedReasonSummary') : '',
      l3Detail: service.blockedReason
        ? t('components.updatePanel.guides.customLocalDetail', { reason: service.blockedReason })
        : '',
    };
  }
  if (service.isExternalNode && !service.remoteUpdateAllowed) {
    return {
      summary: t('components.updatePanel.guides.remoteDisabledSummary'),
      command: 'verdor update --restart',
      l3Summary: t('components.updatePanel.guides.remoteEnableSummary'),
      l3Detail: t('components.updatePanel.guides.remoteEnableDetail'),
    };
  }
  return {
    summary: t('components.updatePanel.guides.defaultSummary'),
    command: 'verdor update --restart',
    l3Summary: service.blockedReason ? t('components.updatePanel.guides.blockedReasonSummary') : '',
    l3Detail: service.blockedReason
      ? t('components.updatePanel.guides.defaultDetail', { reason: service.blockedReason })
      : '',
  };
}
