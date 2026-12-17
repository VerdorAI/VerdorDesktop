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
import { cn } from '@/lib/utils';
import { ReleaseNotesDialog } from './ReleaseNotesDialog';

// ==============================
// 导出属性契约与组件实现
// ==============================

/** {@link LinkedServiceUpdatePanel} 输入属性。 */
export interface LinkedServiceUpdatePanelProps {
  /** 已连设备服务的更新检测与升级状态摘要。 */
  readonly service: LinkedServiceUpdateInfo | null;
  /** 当前宿主更新桥接（Electron 或纯网页端）。 */
  readonly updater?: DesktopUpdaterBridge;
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
  checking = false,
  compact = false,
  className,
}) => {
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
  const manualGuide = resolveManualUpgradeGuide(service);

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
      ? `正在下载服务更新 v${service.latestVersion}（${displayProgress}%）`
      : service.status === 'verifying'
        ? `正在校验服务更新包 v${service.latestVersion}…`
        : service.status === 'staging'
          ? `正在替换本地服务程序 v${service.latestVersion}…`
          : `服务正在重启以应用 v${service.latestVersion}，等待自动重连…`;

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
            <span className="font-medium text-foreground">已连设备服务</span>
            <span
              data-slot="linked-service-current-version"
              className="rounded-sm bg-card px-1.5 py-0.5 font-mono text-[11px] tabular text-foreground"
            >
              v{service.currentVersion}
            </span>
            {service.hasUpdate && !isBusyStage ? (
              <span
                data-slot="linked-service-update-badge"
                className="rounded-sm bg-primary/12 px-1.5 py-0.5 text-[11px] font-medium text-primary"
              >
                发现新版本 v{service.latestVersion}
                {service.mandatory ? ' · 建议尽快升级' : ''}
              </span>
            ) : service.status === 'up-to-date' ? (
              <span className="text-[11.5px] text-muted-foreground">已是最新版本</span>
            ) : null}
          </div>

          {service.os || service.arch ? (
            <div className="text-[11.5px] text-muted-foreground">
              目标运行环境：{[service.os, service.arch].filter(Boolean).join(' / ')}
            </div>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {canTriggerUpdate && service.hasUpdate && !isBusyStage && service.status !== 'blocked_busy' ? (
            <Button
              type="button"
              size="sm"
              data-slot="linked-service-update-btn"
              onClick={() => void updater?.updateLinkedService()}
              className="h-7 gap-1.5 px-2.5 text-[12px]"
            >
              <ArrowUpCircle className="size-3.5" strokeWidth={1.75} />
              <span>
                {service.updateStrategy === 'desktop_managed_ephemeral'
                  ? '更新服务'
                  : '更新并重启服务'}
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
              onClick={() => void updater.checkForUpdates()}
              className="h-7 gap-1 px-2 text-[12px] text-muted-foreground hover:text-foreground"
            >
              <RefreshCw
                className={checking ? 'size-3 animate-spin' : 'size-3'}
                strokeWidth={1.75}
              />
              <span>重新检查</span>
            </Button>
          ) : null}
        </div>
      </div>

      {/* 流式下载 / 校验 / 替换 / 重启进度条（严格单调推进，0% 不伪造初始假进度） */}
      {isBusyStage ? (
        <div data-slot="linked-service-progress" className="space-y-1.5">
          <div className="flex items-center gap-2 text-[12px] text-foreground">
            <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" strokeWidth={1.75} />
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
          aria-label="确认立即更新服务"
          data-slot="linked-service-busy-confirm"
          className="space-y-2.5 rounded-lg border border-primary/35 bg-card px-3.5 py-3 text-[12.5px]"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle
              className="mt-0.5 size-4 shrink-0 text-primary"
              strokeWidth={1.75}
            />
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="font-medium text-foreground">
                当前有 {busyCount} 项任务正在运行，确认立即更新并重启吗？
              </div>
              <div className="text-[12px] text-muted-foreground">
                立即更新会重启当前设备服务并中断进行中的对话或终端任务，也可以等待任务结束后再更新。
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
              稍后再说
            </Button>
            <Button
              type="button"
              size="sm"
              data-slot="linked-service-busy-force-btn"
              onClick={() => void updater?.updateLinkedService({ forceWhenBusy: true })}
              className="h-7 px-2.5 text-[12px]"
            >
              仍然立即更新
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
              className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[12px] font-medium text-primary tx-fast cursor-pointer hover:bg-primary/10"
            >
              <FileText className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              <span>查看新版本更新说明</span>
            </button>
          </div>
          <ReleaseNotesDialog
            open={notesOpen}
            onOpenChange={setNotesOpen}
            title="已连设备服务更新说明"
            currentVersion={service.currentVersion}
            latestVersion={service.latestVersion}
            releaseNotes={service.releaseNotes}
            releaseUrl={service.releaseUrl}
            subtitle={
              service.os || service.arch
                ? `目标运行环境：${[service.os, service.arch].filter(Boolean).join(' / ')}`
                : undefined
            }
            primaryAction={
              canTriggerUpdate && !isBusyStage && service.status !== 'blocked_busy' ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    setNotesOpen(false);
                    void updater?.updateLinkedService();
                  }}
                  className="h-7 gap-1.5 px-2.5 text-[12px]"
                >
                  <ArrowUpCircle className="size-3.5" strokeWidth={1.75} />
                  <span>
                    {service.updateStrategy === 'desktop_managed_ephemeral'
                      ? '更新服务'
                      : '更新并重启服务'}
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
                    <Check className="size-3 text-primary" strokeWidth={1.75} />
                    <span>已复制</span>
                  </>
                ) : (
                  <>
                    <Copy className="size-3" strokeWidth={1.75} />
                    <span>复制命令</span>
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
            <span className="font-medium text-destructive">设备服务更新检查或升级未完成</span>
            {updater ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void updater.checkForUpdates()}
                className="h-7 px-2.5 text-[11.5px]"
              >
                重试检查
              </Button>
            ) : null}
          </div>
          {service.error ? (
            <details className="text-[11.5px] text-muted-foreground">
              <summary className="cursor-pointer hover:text-foreground">查看详情</summary>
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
                      <Check className="size-3 text-primary" strokeWidth={1.75} />
                      <span>已复制详情</span>
                    </>
                  ) : (
                    <>
                      <Copy className="size-3" strokeWidth={1.75} />
                      <span>复制详情</span>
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

function resolveManualUpgradeGuide(service: LinkedServiceUpdateInfo): ManualUpgradeGuide {
  if (service.installKind === 'container') {
    return {
      summary: '当前设备运行在容器环境中，请拉取最新镜像并重新创建容器以完成升级。',
      command: 'docker compose pull && docker compose up -d',
      l3Summary: '查看环境说明',
      l3Detail: '容器镜像内的运行文件为只读层，推荐通过拉取新版本镜像并滚动重建完成更新。',
    };
  }
  if (service.installKind === 'package_managed') {
    const isDarwin = service.os.trim().toLowerCase() === 'darwin';
    return {
      summary: isDarwin
        ? '当前设备服务由系统包管理器托管，请在对应主机使用 Homebrew 执行升级。'
        : '当前设备服务由系统包管理器托管，请在对应主机使用原安装方式或系统包管理工具执行升级，不支持直接覆盖程序文件。',
      command: isDarwin ? 'brew upgrade verdor' : '',
      l3Summary: '查看环境说明',
      l3Detail: `当前安装形态受包管理器只读约束（原因：${service.blockedReason || 'package_manager_managed'}），不支持原地覆盖二进制。`,
    };
  }
  if (!service.isExternalNode && service.updateStrategy === 'external_guide') {
    return {
      summary:
        '当前本机服务正从自定义路径启动，为避免误覆盖默认托管目录，请手动更新该自定义路径下的服务程序。',
      command: '',
      l3Summary: service.blockedReason ? '查看受限原因' : '',
      l3Detail: service.blockedReason
        ? `当前本地服务未使用默认托管路径启动（${service.blockedReason}），桌面端不会自动覆盖默认目录中的程序。`
        : '',
    };
  }
  if (service.isExternalNode && !service.remoteUpdateAllowed) {
    return {
      summary:
        '出于安全保护，该远端设备默认关闭了远程一键更新。请在目标主机终端运行以下命令完成升级：',
      command: 'verdor update --restart',
      l3Summary: '如何在目标主机开启远程更新？',
      l3Detail:
        '在目标主机的 ~/.verdor/daemon/settings.json 中设置 "update": { "allow_remote_update": true } 并重启服务，即可在桌面端或网页端直接触发安全更新。',
    };
  }
  return {
    summary: '请在目标主机运行以下命令以升级并平滑重启服务：',
    command: 'verdor update --restart',
    l3Summary: service.blockedReason ? '查看受限原因' : '',
    l3Detail: service.blockedReason
      ? `宿主机报告当前运行目录不可直接写入（${service.blockedReason}），请使用具备对应权限的账户在宿主机完成替换。`
      : '',
  };
}
