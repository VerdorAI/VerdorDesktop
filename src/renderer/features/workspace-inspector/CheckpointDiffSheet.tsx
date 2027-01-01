/**
 * `[Renderer]` 对话记录（Turn Checkpoint）宽屏 3/4 屏差异审阅 Sheet（无内框满铺 + 原地高斯模糊切文件）。
 */

import * as React from 'react';
import { ChevronsRight, FileCode2, History, Loader2 } from 'lucide-react';
import type { CheckpointFileChange__Output } from '@shared/types/index';
import { DiffViewer } from '@/components/common';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import { FileTypeColorIcon } from '@/components/icons';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform';
import { useSessionStore } from '@/stores/session.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { useTransientLocalBlur } from '@/features/right-side/files/filePreview';
import { getFileBasename } from '@/features/right-side/rightPaneUtils';

// ==============================
// 导出目标契约与 Props 接口
// ==============================

/** 对话记录差异预览定位目标（`path === ''` 表示该轮全部变更汇总）。 */
export interface CheckpointDiffTarget {
  /** 归属会话 ID，用于切会话瞬间在渲染期同步隔离，杜绝跨会话脏请求。 */
  readonly sessionId: string;
  readonly turnId: string;
  readonly displayIndex: number;
  readonly title: string;
  readonly mountKey: string;
  readonly mountAlias: string;
  readonly path: string;
  readonly files: readonly CheckpointFileChange__Output[];
}

/** {@link CheckpointDiffSheet} 组件属性。 */
export interface CheckpointDiffSheetProps {
  /** 当前审阅的轮次与文件定位目标。 */
  readonly target: CheckpointDiffTarget;
  /** 切换至同轮其他文件或全部差异时的回调。 */
  readonly onSelectFile?: (mountKey: string, mountAlias: string, path: string) => void;
  /** 收起覆盖式详情 Sheet 的回调（内嵌双栏态可省略）。 */
  readonly onCollapse?: () => void;
  /** 可选附加容器类名。 */
  readonly className?: string;
}

// ==============================
// 私有路径格式化辅助
// ==============================

function formatDisplayPath(mountAlias: string, path: string): string {
  const alias = mountAlias.trim();
  if (!alias || alias === 'root') return path;
  return `${alias}/${path}`;
}

// ==============================
// 导出宽屏差异 Sheet 组件
// ==============================

/**
 * `[Renderer]` 渲染单轮对话记录相对当前磁盘工作区的宽屏满铺 Unified Diff 审阅视图。
 */
export const CheckpointDiffSheet: React.FC<CheckpointDiffSheetProps> = ({
  target,
  onSelectFile,
  onCollapse,
  className,
}) => {
  const { t } = useAppTranslation('rightSide');
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const checkpointRevision = useWorkspaceStore((s) => s.checkpointRevision);

  const [loading, setLoading] = React.useState(false);
  const [diffText, setDiffText] = React.useState('');
  const [truncated, setTruncated] = React.useState(false);
  const [isBinary, setIsBinary] = React.useState(false);
  const [loadError, setLoadError] = React.useState<unknown>(null);

  const blurKey = `${target.sessionId}::${target.turnId}::${target.mountKey}::${target.path}`;
  const bodyBlurRef = useTransientLocalBlur<HTMLDivElement>(blurKey, {
    radiusPx: 2.6,
    durationMs: 190,
    fromOpacity: 0.42,
  });

  React.useEffect(() => {
    if (!activeSessionId || !target.turnId || target.sessionId !== activeSessionId) {
      setDiffText('');
      setTruncated(false);
      setIsBinary(false);
      setLoadError(null);
      return;
    }
    const client = getVerdorClient();
    if (typeof client.getTurnCheckpointDiff !== 'function') {
      return;
    }
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    void client
      .getTurnCheckpointDiff({
        sessionId: activeSessionId,
        turnId: target.turnId,
        mountKey: target.mountKey,
        relativePath: target.path,
        contextLines: 3,
      })
      .then((resp) => {
        if (cancelled) return;
        setDiffText(resp.unifiedDiff ?? '');
        setTruncated(Boolean(resp.truncated));
        setIsBinary(Boolean(resp.isBinary));
      })
      .catch((err) => {
        if (cancelled) return;
        setDiffText('');
        setLoadError(err);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeSessionId, checkpointRevision, target.mountKey, target.path, target.sessionId, target.turnId]);

  const activeFileDisplay = target.path
    ? formatDisplayPath(target.mountAlias, target.path)
    : t('git.checkpoints.allFilesDiffTitle');

  return (
    <section
      data-slot="right-checkpoint-sheet"
      className={cn('flex min-w-0 flex-1 flex-col overflow-hidden bg-card select-none', className)}
    >
      {/* 极简顶部信息条（对齐 GitDiffSheet 高度与韵律） */}
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border/60 px-3 text-xs">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] text-muted-foreground tabular-nums">
            <History className="size-3 text-emphasis" strokeWidth={1.75} aria-hidden="true" />
            <span>#{target.displayIndex}</span>
          </span>
          <span className="min-w-0 truncate text-[12px] font-medium text-foreground" title={target.title}>
            {target.title}
          </span>
          <span aria-hidden="true" className="text-muted-foreground/45">/</span>
          <span className="inline-flex min-w-0 items-center gap-1.5 text-muted-foreground" title={activeFileDisplay}>
            {target.path ? (
              <FileTypeColorIcon filePath={target.path} size={13} className="shrink-0 grayscale" />
            ) : (
              <FileCode2 className="size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            )}
            <span className="truncate font-mono text-[11.5px] text-foreground/85 select-text">
              {target.path ? getFileBasename(target.path) : activeFileDisplay}
            </span>
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {target.path && target.files.length > 1 && onSelectFile ? (
            <button
              type="button"
              onClick={() => onSelectFile('', '', '')}
              className="rounded px-1.5 py-0.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              {t('git.checkpoints.viewAllDiff')}
            </button>
          ) : null}
          {onCollapse ? (
            <button
              type="button"
              data-slot="checkpoint-sheet-collapse-btn"
              title={t('shell.collapseDetail')}
              aria-label={t('shell.collapseDetail')}
              onClick={onCollapse}
              className="rounded px-1.5 py-1 text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              <ChevronsRight className="size-4" strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      {/* 无内框满铺 Diff 主体 */}
      <div
        ref={bodyBlurRef}
        data-slot="checkpoint-sheet-body"
        className="flex min-h-0 flex-1 flex-col overflow-auto select-text"
      >
        {loading ? (
          <div className="flex flex-1 items-center justify-center gap-2 p-6 text-xs text-muted-foreground select-none">
            <Loader2 className="size-3.5 spin-slow text-emphasis" strokeWidth={1.75} aria-hidden="true" />
            <span>{t('git.checkpoints.loadingDiff')}</span>
          </div>
        ) : loadError ? (
          <div role="alert" className="flex flex-1 items-center justify-center p-6 text-xs text-destructive select-none">
            <ErrorMessage error={loadError} action={t('git.checkpoints.loadDiffFailed')} />
          </div>
        ) : isBinary && !diffText.trim() ? (
          <div className="flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground select-none">
            {t('git.checkpoints.binaryDiff')}
          </div>
        ) : diffText.trim() ? (
          <div className="min-h-0 flex-1">
            <DiffViewer
              filePath={target.path || t('git.checkpoints.allFilesDiffTitle')}
              diff={diffText}
              showModeToggle
            />
            {truncated ? (
              <div className="border-t border-border/60 bg-muted/35 px-3 py-1.5 text-[11px] text-muted-foreground select-none">
                {t('git.checkpoints.diffTruncated')}
              </div>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground select-none">
            {t('git.checkpoints.noDiff')}
          </div>
        )}
      </div>
    </section>
  );
};
CheckpointDiffSheet.displayName = 'CheckpointDiffSheet';
