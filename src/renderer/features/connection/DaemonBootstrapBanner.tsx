/**
 * `[Renderer]` 首次启动缺失本地运行服务时的按需下载引导卡片。
 *
 * @remarks
 * 严守 `spec/0007`（自然中文、三段式错误与三路恢复出口）与 `spec/0008`（语义 Token、
 * 零 `transition-all`、默认 `user-select: none`）。
 */

import * as React from 'react';
import { presentError } from '@/lib/presentError';
import { FolderOpen, Globe, Loader2, RefreshCw } from 'lucide-react';
import { clampPercentInt } from '@shared/contracts/apis/updater';
import type { DaemonBootstrapState } from '@shared/contracts/desktop-api';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

// ==============================
// 导出属性契约与本地服务准备卡片组件
// ==============================

/** {@link DaemonBootstrapBanner} 输入属性。 */
export interface DaemonBootstrapBannerProps {
  /** 当前本地服务下载准备状态。 */
  readonly bootstrap: DaemonBootstrapState;
  /** 手选本地服务程序失败时的提示消息。 */
  readonly selectError?: string | null;
  /** 点击「重试下载」或「下载本地运行服务」的回调。 */
  readonly onRetryDownload: () => void;
  /** 点击「选择本地已有服务程序」的回调。 */
  readonly onSelectLocalBinary: () => void;
  /** 可选：点击「跳过，先连接远端设备」的回调。 */
  readonly onSkipToRemote?: () => void;
  /** 附加到外层容器的样式类名。 */
  readonly className?: string;
}

/**
 * `[Renderer]` 首次启动缺少本机服务程序时的实时准备进度与离线三路出口卡片。
 */
export const DaemonBootstrapBanner: React.FC<DaemonBootstrapBannerProps> = ({
  bootstrap,
  selectError,
  onRetryDownload,
  onSelectLocalBinary,
  onSkipToRemote,
  className,
}) => {
  const peakRef = React.useRef<{ key: string; value: number }>({ key: '', value: 0 });
  const isPreparing =
    bootstrap.status === 'checking' ||
    bootstrap.status === 'downloading' ||
    bootstrap.status === 'verifying';
  const isError = bootstrap.status === 'error';
  const isMissing = bootstrap.status === 'missing';

  const cycleKey = bootstrap.targetVersion || '__bootstrap__';
  let displayProgress = 0;
  if (!isPreparing) {
    peakRef.current = { key: cycleKey, value: 0 };
  } else {
    const rawPct =
      bootstrap.status === 'verifying' ? 100 : clampPercentInt(bootstrap.progressPercent);
    if (peakRef.current.key !== cycleKey) {
      peakRef.current = { key: cycleKey, value: rawPct };
    } else if (rawPct > peakRef.current.value) {
      peakRef.current.value = rawPct;
    }
    displayProgress = peakRef.current.value;
  }

  if (!isPreparing && !isError && !isMissing) {
    return null;
  }

  const versionTag = bootstrap.targetVersion ? `（v${bootstrap.targetVersion}）` : '';
  const statusHeadline =
    bootstrap.status === 'checking'
      ? '正在查询适配当前系统的本地运行服务…'
      : bootstrap.status === 'verifying'
        ? `正在校验本地运行服务${versionTag}完整性…`
        : bootstrap.status === 'downloading'
          ? `正在准备本地运行服务${versionTag}…`
          : isError
            ? '未能自动准备本地运行服务'
            : '尚未准备本地运行服务';

  return (
    <div
      data-slot="daemon-bootstrap-banner"
      role={isError ? 'alert' : 'status'}
      className={cn(
        'space-y-3 rounded-lg border px-3.5 py-3 text-[12.5px]',
        isError
          ? 'border-destructive/35 bg-destructive/8 text-foreground'
          : 'border-primary/30 bg-card text-foreground',
        className,
      )}
    >
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {isPreparing ? (
            <Loader2 className="size-4 shrink-0 animate-spin text-primary" strokeWidth={1.75} />
          ) : null}
          <span
            data-slot="daemon-bootstrap-headline"
            className={cn('font-medium', isError ? 'text-destructive' : 'text-foreground')}
          >
            {statusHeadline}
          </span>
        </div>
        {bootstrap.status === 'downloading' ? (
          <span
            data-slot="daemon-bootstrap-percent"
            className="shrink-0 font-mono text-[12px] tabular text-primary"
          >
            {displayProgress}%
          </span>
        ) : null}
      </div>

      {isPreparing ? (
        <div className="space-y-1.5">
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              data-slot="daemon-bootstrap-progress-bar"
              className="h-full rounded-full bg-primary transition-[width] duration-200 ease-out"
              style={{ width: `${displayProgress}%` }}
            />
          </div>
          <p className="text-[11.5px] text-muted-foreground">
            首次启动会自动下载并校验官方签名程序，完成后即可直接进入工作台。
          </p>
        </div>
      ) : null}

      {isError || isMissing ? (
        <div className="space-y-2.5">
          <p className="text-[12px] leading-relaxed text-muted-foreground">
            {isError
              ? '当前网络可能受限或无法访问官方下载服务。你可以重试下载、手动选择本地已有服务程序，或先连接远端设备。'
              : '系统未在本机检测到可用的运行服务程序，可立即自动下载，或手动选择已有程序。'}
          </p>

          <div
            data-slot="daemon-bootstrap-actions"
            className="flex flex-wrap items-center gap-2"
          >
            <Button
              type="button"
              size="sm"
              data-slot="daemon-bootstrap-retry-btn"
              onClick={onRetryDownload}
              className="h-7 gap-1.5 px-2.5 text-[12px]"
            >
              <RefreshCw className="size-3.5" strokeWidth={1.75} />
              <span>{isError ? '重试下载' : '自动下载服务'}</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              data-slot="daemon-bootstrap-select-btn"
              onClick={onSelectLocalBinary}
              className="h-7 gap-1.5 px-2.5 text-[12px]"
            >
              <FolderOpen className="size-3.5" strokeWidth={1.75} />
              <span>选择本地已有服务程序</span>
            </Button>

            {onSkipToRemote ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-slot="daemon-bootstrap-skip-btn"
                onClick={onSkipToRemote}
                className="h-7 gap-1.5 px-2.5 text-[12px] text-muted-foreground hover:text-foreground"
              >
                <Globe className="size-3.5" strokeWidth={1.75} />
                <span>跳过，先连接远端设备</span>
              </Button>
            ) : null}
          </div>

          {selectError ? (
            <div
              data-slot="daemon-bootstrap-select-error"
              className="text-[11.5px] text-destructive"
            >
              {presentError(selectError).message}
            </div>
          ) : null}

          {bootstrap.error ? (
            <details className="text-[11.5px] text-muted-foreground">
              <summary className="cursor-pointer hover:text-foreground">查看详情</summary>
              <pre className="mt-1.5 max-h-24 select-all overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-background/80 p-2 font-mono text-[11px] text-muted-foreground">
                {presentError(bootstrap.error).message}
              </pre>
            </details>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
DaemonBootstrapBanner.displayName = 'DaemonBootstrapBanner';
