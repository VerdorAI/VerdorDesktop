/**
 * `[Renderer]` 产物不可变版本历史时间线与恢复面板（`design/0071 §2.2` / `plan/0083` Stage 4A）。
 *
 * @remarks
 * 展示产物全量不可变历史版本（版本号、作者来源、变更说明、文件数/体积、创建时间），
 * 支持点击切至历史只读版本预览、选择任意两版本对比差异以及带可选备注的一键「恢复为新版本」。
 */

import * as React from 'react';
import {
  ArrowLeft,
  Clock,
  GitCompareArrows,
  History,
  RotateCcw,
} from 'lucide-react';
import type { ArtifactSummaryDto, ArtifactVersionSummaryDto } from '@shared/types/artifact';
import { Button } from '@/components/ui/button';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { formatBytes, formatRelativeTime } from '@/lib/format';
import { cn } from '@/lib/utils';

// ==============================
// 导出组件 Props 接口
// ==============================

/**
 * {@link ArtifactVersionHistory} 版本历史抽屉属性契约。
 */
export interface ArtifactVersionHistoryProps {
  /** 当前产物摘要。 */
  readonly artifact: ArtifactSummaryDto;
  /** 不可变版本历史列表（通常按版本号降序排列）。 */
  readonly versions: readonly ArtifactVersionSummaryDto[];
  /** 当前正在查看的版本号。 */
  readonly activeVersion: number;
  /** 是否禁止恢复操作（例如归档会话或回收站预览）。 */
  readonly readOnly?: boolean;
  /** 切换到指定版本预览的回调（传 `null` 或 `headVersion` 表示回到最新）。 */
  readonly onSelectVersion: (version: number | null) => void;
  /** 触发对比任意两个版本差异的回调。 */
  readonly onCompareVersions: (fromVersion: number, toVersion: number) => void;
  /** 触发将目标历史版本恢复为新版本的回调。 */
  readonly onRestoreVersion: (targetVersion: number, note?: string) => Promise<void> | void;
  /** 关闭版本历史面板返回预览的回调。 */
  readonly onClose?: () => void;
  /** 可选附加容器样式类名。 */
  readonly className?: string;
}

// ==============================
// 导出版本历史组件
// ==============================

/**
 * `[Renderer]` 产物版本历史时间线与恢复组件。
 */
export const ArtifactVersionHistory: React.FC<ArtifactVersionHistoryProps> = ({
  artifact,
  versions,
  activeVersion,
  readOnly = false,
  onSelectVersion,
  onCompareVersions,
  onRestoreVersion,
  onClose,
  className,
}) => {
  const { t } = useAppTranslation('rightSide');

  const sortedVersions = React.useMemo(
    () => [...versions].sort((a, b) => b.version - a.version),
    [versions],
  );

  const [compareFrom, setCompareFrom] = React.useState<number>(() => {
    if (sortedVersions.length >= 2) {
      return sortedVersions[1]!.version;
    }
    return Math.max(1, artifact.headVersion - 1);
  });
  const [compareTo, setCompareTo] = React.useState<number>(
    () => sortedVersions[0]?.version ?? artifact.headVersion,
  );
  const [confirmRestoreVersion, setConfirmRestoreVersion] = React.useState<number | null>(null);
  const [restoreNote, setRestoreNote] = React.useState('');
  const [restoring, setRestoring] = React.useState(false);

  React.useEffect(() => {
    if (sortedVersions.length >= 2) {
      setCompareTo(sortedVersions[0]!.version);
      setCompareFrom(sortedVersions[1]!.version);
    } else if (sortedVersions.length === 1) {
      setCompareTo(sortedVersions[0]!.version);
      setCompareFrom(sortedVersions[0]!.version);
    }
    setConfirmRestoreVersion(null);
    setRestoreNote('');
  }, [artifact.artifactId, sortedVersions]);

  const handleConfirmRestore = React.useCallback(async () => {
    if (confirmRestoreVersion === null || restoring) return;
    setRestoring(true);
    try {
      await onRestoreVersion(confirmRestoreVersion, restoreNote.trim() || undefined);
      setConfirmRestoreVersion(null);
      setRestoreNote('');
    } finally {
      setRestoring(false);
    }
  }, [confirmRestoreVersion, onRestoreVersion, restoreNote, restoring]);

  return (
    <div
      data-slot="artifact-version-history"
      data-artifact-id={artifact.artifactId}
      className={cn(
        'flex min-h-0 flex-1 flex-col overflow-hidden bg-background select-none',
        className,
      )}
    >
      {/* 顶栏 */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-muted/25 px-3.5 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <History className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} aria-hidden="true" />
          <span className="text-[12.5px] font-medium text-foreground">
            {t('artifacts.history.title')}
          </span>
          <span className="text-[11px] text-muted-foreground tabular">
            ({sortedVersions.length})
          </span>
        </div>

        {onClose ? (
          <button
            type="button"
            data-slot="artifact-history-close-btn"
            onClick={onClose}
            className="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-md px-2 text-[11.5px] font-medium text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
          >
            <ArrowLeft className="size-3" strokeWidth={1.75} aria-hidden="true" />
            <span>{t('artifacts.actions.viewRendered')}</span>
          </button>
        ) : null}
      </div>

      {/* 任意两版本对比快捷条 */}
      {sortedVersions.length >= 2 ? (
        <div
          data-slot="artifact-history-compare-bar"
          className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border/60 bg-muted/15 px-3.5 py-2 text-[11.5px]"
        >
          <select
            data-slot="artifact-history-from-select"
            aria-label={t('artifacts.diff.selectFromVersion')}
            value={compareFrom}
            onChange={(event) => setCompareFrom(Number(event.target.value))}
            className="h-6.5 cursor-pointer rounded-md border border-border bg-card px-2 font-mono text-[11px] text-foreground focus:border-primary focus:outline-none"
          >
            {sortedVersions.map((ver) => (
              <option key={ver.version} value={ver.version}>
                {t('artifacts.badges.versionTag', { version: ver.version })}
              </option>
            ))}
          </select>
          <span className="text-muted-foreground">→</span>
          <select
            data-slot="artifact-history-to-select"
            aria-label={t('artifacts.diff.selectToVersion')}
            value={compareTo}
            onChange={(event) => setCompareTo(Number(event.target.value))}
            className="h-6.5 cursor-pointer rounded-md border border-border bg-card px-2 font-mono text-[11px] text-foreground focus:border-primary focus:outline-none"
          >
            {sortedVersions.map((ver) => (
              <option key={ver.version} value={ver.version}>
                {t('artifacts.badges.versionTag', { version: ver.version })}
              </option>
            ))}
          </select>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-slot="artifact-history-compare-btn"
            disabled={compareFrom === compareTo}
            onClick={() => onCompareVersions(compareFrom, compareTo)}
            className="ml-auto h-6.5 px-2.5 text-[11.5px]"
          >
            <GitCompareArrows className="size-3" strokeWidth={1.75} aria-hidden="true" />
            <span>{t('artifacts.actions.openDiff')}</span>
          </Button>
        </div>
      ) : null}

      {/* 版本时间线列表 */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3.5">
        {sortedVersions.length === 0 ? (
          <div
            data-slot="artifact-history-empty"
            className="flex flex-col items-center justify-center gap-2 py-12 text-center text-muted-foreground"
          >
            <Clock className="size-6 opacity-55" strokeWidth={1.6} aria-hidden="true" />
            <span className="text-[12.5px]">{t('artifacts.history.empty')}</span>
          </div>
        ) : (
          <ol className="space-y-2.5">
            {sortedVersions.map((ver, idx) => {
              const isLatest = ver.version === artifact.headVersion;
              const isActive = ver.version === activeVersion;
              const previousVer = sortedVersions[idx + 1]?.version;
              const isConfirmingRestore = confirmRestoreVersion === ver.version;
              const authorLabel = ver.authorSessionId
                ? t('artifacts.history.authorSession')
                : t('artifacts.comments.authorUser');

              return (
                <li
                  key={ver.version}
                  data-slot="artifact-version-item"
                  data-version={ver.version}
                  data-active={isActive ? 'true' : 'false'}
                  className={cn(
                    'rounded-lg border p-3 tx-fast',
                    isActive
                      ? 'border-emphasis/45 bg-emphasis/5'
                      : 'border-border/75 bg-card hover:border-border',
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      data-slot="artifact-version-select-btn"
                      onClick={() => onSelectVersion(isLatest ? null : ver.version)}
                      className="flex min-w-0 cursor-pointer items-center gap-2 text-left focus:outline-none"
                    >
                      <span className="font-mono text-[12.5px] font-medium text-foreground">
                        {t('artifacts.history.versionLabel', { version: ver.version })}
                      </span>
                      {isLatest ? (
                        <StatusMicroBadge tone="primary">
                          {t('artifacts.history.currentBadge')}
                        </StatusMicroBadge>
                      ) : null}
                    </button>

                    <span className="text-[11px] text-muted-foreground tabular">
                      {formatRelativeTime(ver.createdUnixMs)}
                    </span>
                  </div>

                  {ver.note ? (
                    <p className="mt-1.5 text-[12px] leading-relaxed text-foreground/90">
                      {ver.note}
                    </p>
                  ) : null}

                  <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-muted-foreground">
                    <span>{authorLabel}</span>
                    <span>·</span>
                    <span className="tabular">
                      {t('artifacts.history.fileCount', { count: ver.fileCount })}
                    </span>
                    <span>·</span>
                    <span className="tabular">{formatBytes(ver.totalBytes)}</span>
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    {previousVer !== undefined ? (
                      <button
                        type="button"
                        data-slot="artifact-version-compare-prev"
                        onClick={() => onCompareVersions(previousVer, ver.version)}
                        className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border border-border/80 bg-background px-2 text-[11px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
                      >
                        <GitCompareArrows className="size-3" strokeWidth={1.75} aria-hidden="true" />
                        <span>{t('artifacts.history.compareWithPrevious')}</span>
                      </button>
                    ) : null}

                    {!isLatest ? (
                      <button
                        type="button"
                        data-slot="artifact-version-compare-latest"
                        onClick={() => onCompareVersions(ver.version, artifact.headVersion)}
                        className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border border-border/80 bg-background px-2 text-[11px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
                      >
                        <span>{t('artifacts.history.compareWithLatest')}</span>
                      </button>
                    ) : null}

                    {!isLatest && !readOnly ? (
                      <button
                        type="button"
                        data-slot="artifact-version-restore-trigger"
                        onClick={() => {
                          setConfirmRestoreVersion(isConfirmingRestore ? null : ver.version);
                          setRestoreNote('');
                        }}
                        className="ml-auto inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-[11px] font-medium text-emphasis tx-fast hover:bg-emphasis/10"
                      >
                        <RotateCcw className="size-3" strokeWidth={1.75} aria-hidden="true" />
                        <span>{t('artifacts.history.restoreAsNew')}</span>
                      </button>
                    ) : null}
                  </div>

                  {isConfirmingRestore ? (
                    <div
                      data-slot="artifact-version-restore-confirm"
                      className="mt-2.5 space-y-2 rounded-md border border-border/80 bg-muted/35 p-2.5"
                    >
                      <div className="text-[11.5px] font-medium text-foreground">
                        {t('artifacts.history.restoreConfirmTitle', { version: ver.version })}
                      </div>
                      <p className="text-[11px] leading-relaxed text-muted-foreground">
                        {t('artifacts.history.restoreConfirmDesc', { version: ver.version })}
                      </p>
                      <input
                        type="text"
                        value={restoreNote}
                        onChange={(event) => setRestoreNote(event.target.value)}
                        placeholder={t('artifacts.history.restoreNotePlaceholder')}
                        className="h-7 w-full rounded-md border border-input bg-background px-2 text-[11.5px] text-foreground placeholder:text-muted-foreground/70 focus:border-primary focus:outline-none select-text"
                      />
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={restoring}
                          onClick={() => {
                            setConfirmRestoreVersion(null);
                            setRestoreNote('');
                          }}
                          className="h-6.5 px-2 text-[11px]"
                        >
                          {t('artifacts.actions.cancel')}
                        </Button>
                        <Button
                          type="button"
                          variant="default"
                          size="sm"
                          data-slot="artifact-version-restore-confirm-btn"
                          disabled={restoring}
                          onClick={() => void handleConfirmRestore()}
                          className="h-6.5 px-2.5 text-[11px]"
                        >
                          {restoring
                            ? t('artifacts.history.restoring')
                            : t('artifacts.actions.confirm')}
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </div>
  );
};
ArtifactVersionHistory.displayName = 'ArtifactVersionHistory';
