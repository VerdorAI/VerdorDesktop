/**
 * `[Renderer]` 对话记录（Turn Checkpoints）轻量时间线概览与按需详情/文件变更组件（`design/0040`、`design/0043`）。
 *
 * @remarks
 * - **视觉 100% 复用 Git 历史原语**：直接复用 {@link CommitGraphSvg}、{@link CommitGraphContinuationRail}、
 *   {@link GitTimelineCompactRowContent}、{@link GitTimelineBadge} 与 {@link GitTimelineSearchInput}，
 *   保持与「历史」视图像素级一致的 46px 紧凑双行、单泳道 SVG 轨道、语义胶囊与全宽悬停滑板；
 * - **零全量拉取阻塞**：列表首屏通过 `listTurnCheckpoints({ summaryOnly: true })` 纯 SQLite 毫秒级获取轮次概览
 *   （不拉取明细文件清单，不触发全量工作区 Git diff）；仅当用户点击具体某一轮时才通过
 *   `getTurnCheckpointDetail` 按需拉取该轮累计文件变更明细，点击具体文件时再按需加载 Diff；
 * - **标准原地高斯模糊切换**：展开态详情加载切换与搜索过滤状态切态遵守 `spec/0008` 默认纯原地高斯模糊范式（`yPx = 0`）。
 */

import * as React from 'react';
import { ContextMenu } from '@base-ui/react/context-menu';
import {
  AlertCircle,
  FileCode2,
  History,
  Loader2,
  MessageSquareText,
  Redo2,
  RefreshCw,
  RotateCcw,
  Undo2,
} from 'lucide-react';
import {
  extractStructuredErrorReason,
  type CheckpointFileChange__Output,
  type RollbackMode,
  type TurnCheckpointSummary__Output,
} from '@shared/types/index';
import { DiffViewer } from '@/components/common';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import { FileTypeColorIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useHoverPlate } from '@/components/ui/useHoverPlate';
import { VelvetCollapse } from '@/components/ui/velvet-collapse';
import {
  FILE_GIT_STATUS_META,
  normalizeFileGitStatus,
} from '@/features/right-side/files/FileGitStatusBadge';
import { useTransientLocalBlur } from '@/features/right-side/files/filePreview';
import { gitStatusLetter } from '@/features/right-side/git/gitChanges';
import {
  CommitGraphContinuationRail,
  CommitGraphSvg,
  GIT_TIMELINE_COMPACT_ROW_HEIGHT,
  GIT_TIMELINE_HOVER_PLATE_CLASS,
  GIT_TIMELINE_ROW_BASE_CLASS,
  GIT_TIMELINE_SINGLE_LANE_WIDTH,
  GitTimelineBadge,
  GitTimelineCompactRowContent,
  GitTimelineSearchInput,
  buildLinearTimelineGraphLayout,
} from '@/features/right-side/git/GitTimelineRowPrimitives';
import { getFileBasename } from '@/features/right-side/rightPaneUtils';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { formatRelativeTimeIntl } from '@/lib/formatIntl';
import { presentError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import type { CheckpointDiffTarget } from './CheckpointDiffSheet';

// ==============================
// 导出组件 Props 接口
// ==============================

/**
 * {@link CheckpointsTab} 组件属性。
 */
export interface CheckpointsTabProps {
  /** 可选附加根容器类名。 */
  readonly className?: string;
  /** 当宿主（如 `RightGitPane`）已打开左侧宽屏差异 Sheet 时传入当前审阅目标，用于高亮对应文件行。 */
  readonly activeDiffTarget?: CheckpointDiffTarget | null;
  /** 点击具体变更文件或「查看全部差异」时由宿主承接宽屏 Diff Sheet；未传时退化为展开区按需内联预览。 */
  readonly onOpenFileDiff?: (target: CheckpointDiffTarget) => void;
  /** 当前正在审阅的轮次因回退从活跃列表移除时通知宿主自动清空并收起差异 Sheet。 */
  readonly onActiveDiffInvalidated?: () => void;
}

// ==============================
// 私有格式化与兼容判定辅助
// ==============================

function formatCheckpointFileDisplay(file: CheckpointFileChange__Output): string {
  const alias = file.mountAlias.trim();
  if (!alias || alias === 'root') {
    return file.path;
  }
  return `${alias}/${file.path}`;
}

function formatCheckpointParentHint(file: CheckpointFileChange__Output): string | null {
  const normalized = formatCheckpointFileDisplay(file).replace(/\\/g, '/');
  const slashIdx = normalized.lastIndexOf('/');
  return slashIdx > 0 ? normalized.slice(0, slashIdx) : null;
}

function isUnimplementedError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /\bUNIMPLEMENTED\b|12 UNIMPLEMENTED|unimplemented/i.test(msg);
}

// ==============================
// 私有展开详情子面板（独立持有纯原地高斯模糊切换）
// ==============================

interface ExpandedTurnDetailBodyProps {
  readonly cp: TurnCheckpointSummary__Output;
  readonly displayIndex: number;
  readonly titleText: string;
  readonly loadingDetail: boolean;
  readonly detailError: unknown;
  readonly supportsFiles: boolean;
  readonly canBoth: boolean;
  readonly canChat: boolean;
  readonly canFile: boolean;
  readonly busyAction: 'undo' | 'redo' | 'rollback' | null;
  readonly activeDiffTarget: CheckpointDiffTarget | null;
  readonly hasExternalDiffHost: boolean;
  readonly inlineFileKey: { readonly turnId: string; readonly mountKey: string; readonly path: string } | null;
  readonly loadingDiff: boolean;
  readonly diffText: string;
  readonly diffTruncated: boolean;
  readonly diffBinary: boolean;
  readonly onRetryDetail: () => void;
  readonly onHoverRow: (target: HTMLElement) => void;
  readonly onOpenDiff: (file?: CheckpointFileChange__Output) => void;
  readonly onRollback: (mode: RollbackMode) => void;
}

const ExpandedTurnDetailBody: React.FC<ExpandedTurnDetailBodyProps> = ({
  cp,
  loadingDetail,
  detailError,
  supportsFiles,
  canBoth,
  canChat,
  canFile,
  busyAction,
  activeDiffTarget,
  hasExternalDiffHost,
  inlineFileKey,
  loadingDiff,
  diffText,
  diffTruncated,
  diffBinary,
  onRetryDetail,
  onHoverRow,
  onOpenDiff,
  onRollback,
}) => {
  const { t } = useAppTranslation(['rightSide', 'common']);
  const phase = loadingDetail ? 'loading' : detailError ? 'error' : 'ready';
  const detailBlurRef = useTransientLocalBlur<HTMLDivElement>(`${cp.turnId}::${phase}`, {
    radiusPx: 2.4,
    durationMs: 185,
    fromOpacity: 0.4,
  });

  return (
    <div ref={detailBlurRef} className="min-w-0 flex-1 space-y-1 pt-0.5">
      {loadingDetail ? (
        <div
          data-slot="checkpoint-detail-loading"
          role="status"
          aria-live="polite"
          className="flex items-center gap-1.5 px-1.5 py-1.5 text-[11px] text-muted-foreground"
        >
          <Loader2 className="size-3 spin-slow text-emphasis" strokeWidth={1.75} aria-hidden="true" />
          <span>{t('git.checkpoints.loadingDetail')}</span>
        </div>
      ) : detailError ? (
        <div
          data-slot="checkpoint-detail-error"
          role="alert"
          className="flex items-center justify-between gap-2 rounded-md bg-destructive/10 px-2 py-1.5 text-[11px] text-destructive"
        >
          <span className="min-w-0 flex-1">
            <ErrorMessage error={detailError} action={t('git.checkpoints.loadDetailFailed')} />
          </span>
          <button
            type="button"
            onClick={onRetryDetail}
            className="inline-flex h-5 shrink-0 cursor-pointer items-center gap-1 rounded px-1.5 text-[10.5px] font-medium text-foreground tx-fast hover:bg-accent"
          >
            <RefreshCw className="size-2.5" strokeWidth={1.75} aria-hidden="true" />
            <span>{t('common:actions.retry')}</span>
          </button>
        </div>
      ) : cp.files.length > 0 ? (
        <div data-slot="checkpoint-file-list" className="space-y-0.5">
          {cp.files.map((file) => {
            const displayPath = formatCheckpointFileDisplay(file);
            const parentHint = formatCheckpointParentHint(file);
            const statusCode = normalizeFileGitStatus(file.status);
            const statusTone = statusCode
              ? FILE_GIT_STATUS_META[statusCode].badgeClassName
              : 'bg-muted/60 text-muted-foreground';
            const isFileActive = hasExternalDiffHost
              ? activeDiffTarget?.turnId === cp.turnId &&
                activeDiffTarget.mountKey === file.mountKey &&
                activeDiffTarget.path === file.path
              : inlineFileKey?.turnId === cp.turnId &&
                inlineFileKey.mountKey === file.mountKey &&
                inlineFileKey.path === file.path;

            return (
              <button
                key={`${file.mountKey}:${file.path}`}
                type="button"
                data-slot="checkpoint-file-row"
                data-active={isFileActive ? 'true' : undefined}
                title={t('git.checkpoints.viewFileDiffTitle', { path: displayPath })}
                disabled={!supportsFiles}
                onMouseEnter={(event) => onHoverRow(event.currentTarget)}
                onClick={() => onOpenDiff(file)}
                className={cn(
                  'relative flex h-[26px] w-full cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-left text-xs outline-none tx-fast disabled:cursor-default disabled:opacity-65 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring',
                  isFileActive &&
                    "bg-accent text-foreground before:absolute before:inset-y-0 before:left-0 before:my-auto before:h-3.5 before:w-[2px] before:rounded-full before:bg-primary before:content-['']",
                )}
              >
                <FileTypeColorIcon filePath={file.path} size={13} className="shrink-0 grayscale" />
                <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-foreground/90">
                  {getFileBasename(file.path)}
                  {parentHint ? (
                    <span className="ml-1.5 text-[10px] text-muted-foreground/65">
                      {parentHint}
                    </span>
                  ) : null}
                </span>
                {!file.isBinary && (file.additions > 0 || file.deletions > 0) ? (
                  <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[10px] tabular-nums">
                    {file.additions > 0 ? (
                      <span className="text-diff-add-fg">+{file.additions}</span>
                    ) : null}
                    {file.deletions > 0 ? (
                      <span className="text-diff-del-fg">-{file.deletions}</span>
                    ) : null}
                  </span>
                ) : null}
                <span
                  className={cn(
                    'inline-flex size-[16px] shrink-0 items-center justify-center rounded-sm font-mono text-[10px] font-medium leading-none tabular-nums',
                    statusTone,
                  )}
                >
                  {gitStatusLetter(file.status)}
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="px-1.5 py-1 text-[11px] text-muted-foreground/80">
          {t('git.checkpoints.noFileChanges')}
        </div>
      )}

      {cp.skippedLargeFiles.length > 0 ? (
        <div className="px-1.5 text-[10.5px] text-muted-foreground/75">
          {t('git.checkpoints.skippedLargeFiles', { count: cp.skippedLargeFiles.length })}
        </div>
      ) : null}

      {/* 极简无框微操作行：仅在展开态呈现 */}
      <div
        data-slot="checkpoint-actions-bar"
        className="flex flex-wrap items-center justify-between gap-1 pt-0.5 pl-1 text-[10.5px]"
      >
        <div className="flex flex-wrap items-center gap-0.5">
          <span className="mr-0.5 text-muted-foreground/70">
            {t('git.checkpoints.rollbackLabel')}
          </span>
          <button
            type="button"
            disabled={!canBoth || busyAction !== null}
            onClick={() => onRollback('ROLLBACK_MODE_CONVERSATION_AND_FILES')}
            className="inline-flex h-5 cursor-pointer items-center gap-1 rounded px-1.5 font-medium text-emphasis tx-fast hover:bg-emphasis/12 disabled:pointer-events-none disabled:opacity-35"
          >
            <RotateCcw className="size-2.5" strokeWidth={1.75} aria-hidden="true" />
            <span>{t('git.checkpoints.rollbackBoth')}</span>
          </button>
          <button
            type="button"
            disabled={!canChat || busyAction !== null}
            onClick={() => onRollback('ROLLBACK_MODE_CONVERSATION_ONLY')}
            className="inline-flex h-5 cursor-pointer items-center rounded px-1.5 text-muted-foreground tx-fast hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
          >
            {t('git.checkpoints.rollbackChatOnly')}
          </button>
          <button
            type="button"
            disabled={!canFile || busyAction !== null}
            onClick={() => onRollback('ROLLBACK_MODE_FILES_ONLY')}
            className="inline-flex h-5 cursor-pointer items-center rounded px-1.5 text-muted-foreground tx-fast hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
          >
            {t('git.checkpoints.rollbackFilesOnly')}
          </button>
        </div>

        {cp.files.length > 1 && supportsFiles ? (
          <button
            type="button"
            data-slot="checkpoint-view-all-diff-btn"
            onClick={() => onOpenDiff()}
            className="inline-flex h-5 cursor-pointer items-center rounded px-1.5 text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
          >
            {t('git.checkpoints.viewAllDiff')}
          </button>
        ) : null}
      </div>

      {/* 仅当无外置 Sheet（例如独立检查器弹窗）且用户显式点选文件时才内联渲染 Diff */}
      {!hasExternalDiffHost && inlineFileKey?.turnId === cp.turnId ? (
        <div className="pt-1.5">
          {loadingDiff ? (
            <div className="flex items-center gap-2 py-3 text-[11.5px] text-muted-foreground">
              <Loader2 className="size-3.5 spin-slow text-emphasis" strokeWidth={1.75} />
              <span>{t('git.checkpoints.loadingDiff')}</span>
            </div>
          ) : diffBinary && !diffText.trim() ? (
            <div className="rounded-md bg-muted/40 px-2.5 py-2 text-[11.5px] text-muted-foreground">
              {t('git.checkpoints.binaryDiff')}
            </div>
          ) : diffText.trim() ? (
            <div className="overflow-hidden rounded-md border border-border/75 select-text">
              <DiffViewer
                filePath={inlineFileKey.path || t('git.checkpoints.allFilesDiffTitle')}
                diff={diffText}
                showModeToggle
              />
              {diffTruncated ? (
                <div className="border-t border-border/60 bg-muted/40 px-2.5 py-1 text-[11px] text-muted-foreground">
                  {t('git.checkpoints.diffTruncated')}
                </div>
              ) : null}
            </div>
          ) : (
            <div className="rounded-md bg-muted/40 px-2.5 py-2 text-[11.5px] text-muted-foreground">
              {t('git.checkpoints.noDiff')}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
};

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 对话记录轻量时间线列表（复用 Git 历史行/轨道原语）、按需单轮文件明细拉取与三模态回退视图。
 */
export const CheckpointsTab: React.FC<CheckpointsTabProps> = ({
  className,
  activeDiffTarget = null,
  onOpenFileDiff,
  onActiveDiffInvalidated,
}) => {
  const { t, locale } = useAppTranslation(['rightSide', 'common']);
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const session = useSessionStore((s) => s.view.session);
  const committedTurns = useSessionStore((s) => s.committedTurns);
  const hasActiveTurn = useSessionStore((s) => Boolean(s.activeTurn));
  const pendingApprovalsCount = useSessionStore((s) => s.view.pendingApprovals.length);
  const sessionCaps = useSessionStore(
    (s) => s.view.capabilities ?? s.view.session?.harnessCapabilities ?? null,
  );
  const rollbackSession = useSessionStore((s) => s.rollbackSession);
  const redoSession = useSessionStore((s) => s.redoSession);

  const selectedCheckpointTurnId = useWorkspaceStore((s) => s.selectedCheckpointTurnId);
  const checkpointRevision = useWorkspaceStore((s) => s.checkpointRevision);

  const [loadingList, setLoadingList] = React.useState(false);
  const [checkpoints, setCheckpoints] = React.useState<readonly TurnCheckpointSummary__Output[]>(
    [],
  );
  const [detailByTurnId, setDetailByTurnId] = React.useState<
    Readonly<Record<string, TurnCheckpointSummary__Output>>
  >({});
  const [loadingDetailTurnId, setLoadingDetailTurnId] = React.useState<string | null>(null);
  const [detailErrorByTurnId, setDetailErrorByTurnId] = React.useState<
    Readonly<Record<string, unknown>>
  >({});
  const [driftFiles, setDriftFiles] = React.useState<readonly string[]>([]);
  const [searchQuery, setSearchQuery] = React.useState('');
  const [expandedTurnId, setExpandedTurnId] = React.useState<string | null>(null);
  // 独立检查器（无外置 Diff Sheet）模式下的按需内联差异状态
  const [inlineFileKey, setInlineFileKey] = React.useState<{
    readonly turnId: string;
    readonly mountKey: string;
    readonly path: string;
  } | null>(null);
  const [loadingDiff, setLoadingDiff] = React.useState(false);
  const [diffText, setDiffText] = React.useState('');
  const [diffTruncated, setDiffTruncated] = React.useState(false);
  const [diffBinary, setDiffBinary] = React.useState(false);
  const [errorNotice, setErrorNotice] = React.useState<{
    readonly error: unknown;
    readonly action: string;
  } | null>(null);
  const [busyAction, setBusyAction] = React.useState<'undo' | 'redo' | 'rollback' | null>(null);
  const activeDiffTargetRef = React.useRef(activeDiffTarget);
  activeDiffTargetRef.current = activeDiffTarget;
  const onActiveDiffInvalidatedRef = React.useRef(onActiveDiffInvalidated);
  onActiveDiffInvalidatedRef.current = onActiveDiffInvalidated;
  const expandedTurnIdRef = React.useRef(expandedTurnId);
  expandedTurnIdRef.current = expandedTurnId;
  const detailByTurnIdRef = React.useRef(detailByTurnId);
  detailByTurnIdRef.current = detailByTurnId;
  const checkpointsRef = React.useRef(checkpoints);
  checkpointsRef.current = checkpoints;
  const detailScopeGenRef = React.useRef(0);
  const detailReqGenByTurnRef = React.useRef<Record<string, number>>({});
  const [pendingDriftAction, setPendingDriftAction] = React.useState<{
    readonly targetTurnId?: string;
    readonly steps?: number;
    readonly mode: RollbackMode;
  } | null>(null);
  const [confirmingForce, setConfirmingForce] = React.useState(false);

  const listHoverPlate = useHoverPlate({
    rowSelector: '[data-slot="checkpoint-row"], [data-slot="checkpoint-file-row"]',
  });

  const supportsConv = Boolean(sessionCaps?.supportsConversationRollback);
  const supportsFiles = Boolean(sessionCaps?.supportsCheckpointUndo);
  const supportsAny = supportsConv || supportsFiles;
  const isIdle = Boolean(activeSessionId) && !hasActiveTurn && pendingApprovalsCount === 0;

  React.useEffect(() => {
    listHoverPlate.hide();
  }, [checkpoints.length, expandedTurnId, listHoverPlate.hide, activeSessionId, searchQuery]);

  // 按 turnId 提取用户发言首行摘要，便于辨识每轮对话记录。
  const turnPromptById = React.useMemo(() => {
    const map = new Map<string, { index: number; prompt: string; timestampUnixMs: number }>();
    committedTurns.forEach((turn, idx) => {
      const firstUser = turn.items.find((i) => i.kind === 'user');
      const rawText = firstUser && firstUser.kind === 'user' ? firstUser.text.trim() : '';
      const oneLine = rawText.replace(/\s+/g, ' ').slice(0, 64);
      map.set(turn.turnId, {
        index: idx + 1,
        prompt: oneLine || t('git.checkpoints.turnFallbackTitle', { index: idx + 1 }),
        timestampUnixMs: turn.settledUnixMs ?? turn.startedUnixMs,
      });
    });
    return map;
  }, [committedTurns, t]);

  // 按需拉取单个具体轮次的文件变更明细（点选后触发，旧版 Daemon 自动优雅回退）。
  const loadTurnDetail = React.useCallback(
    async (turnId: string, force = false) => {
      if (!activeSessionId || !turnId || !supportsFiles) return;
      if (!force && detailByTurnIdRef.current[turnId]) return;
      const baseSummary = checkpointsRef.current.find((item) => item.turnId === turnId);
      if (!force && baseSummary?.statsComputed) return;

      const client = getVerdorClient();
      const scopeGen = detailScopeGenRef.current;
      const reqGen = (detailReqGenByTurnRef.current[turnId] ?? 0) + 1;
      detailReqGenByTurnRef.current[turnId] = reqGen;

      setLoadingDetailTurnId(turnId);
      setDetailErrorByTurnId((prev) => {
        if (!(turnId in prev)) return prev;
        const next = { ...prev };
        delete next[turnId];
        return next;
      });

      const isCurrent = () =>
        detailScopeGenRef.current === scopeGen && detailReqGenByTurnRef.current[turnId] === reqGen;

      const applyFallbackFullList = async () => {
        if (typeof client.listTurnCheckpoints !== 'function') return;
        const resp = await client.listTurnCheckpoints({
          sessionId: activeSessionId,
          includeFileList: true,
        });
        if (!isCurrent()) return;
        const nextMap: Record<string, TurnCheckpointSummary__Output> = {};
        for (const item of resp.checkpoints ?? []) {
          if (item.turnId) {
            nextMap[item.turnId] = { ...item, statsComputed: true };
          }
        }
        setDetailByTurnId((prev) => ({ ...prev, ...nextMap }));
        if (resp.hasExternalUncommittedDrift) {
          setDriftFiles(resp.externalDriftFiles ?? []);
        }
      };

      try {
        if (typeof client.getTurnCheckpointDetail !== 'function') {
          await applyFallbackFullList();
          return;
        }
        const resp = await client.getTurnCheckpointDetail({
          sessionId: activeSessionId,
          turnId,
        });
        if (!isCurrent()) return;
        if (resp.checkpoint) {
          const hydrated: TurnCheckpointSummary__Output = {
            ...resp.checkpoint,
            statsComputed: true,
          };
          setDetailByTurnId((prev) => ({ ...prev, [turnId]: hydrated }));
        }
        setDriftFiles(resp.hasExternalUncommittedDrift ? resp.externalDriftFiles ?? [] : []);
      } catch (err) {
        if (!isCurrent()) return;
        if (isUnimplementedError(err)) {
          try {
            await applyFallbackFullList();
            return;
          } catch (fallbackErr) {
            if (!isCurrent()) return;
            setDetailErrorByTurnId((prev) => ({ ...prev, [turnId]: fallbackErr }));
            return;
          }
        }
        setDetailErrorByTurnId((prev) => ({ ...prev, [turnId]: err }));
      } finally {
        if (isCurrent()) {
          setLoadingDetailTurnId((cur) => (cur === turnId ? null : cur));
        }
      }
    },
    [activeSessionId, supportsFiles],
  );

  // 拉取服务端轻量轮次概览列表（summaryOnly: true，纯 SQLite 毫秒级响应，不扫描全量文件明细）。
  React.useEffect(() => {
    detailScopeGenRef.current += 1;
    detailReqGenByTurnRef.current = {};
    setDetailByTurnId({});
    setDetailErrorByTurnId({});
    setLoadingDetailTurnId(null);

    if (!activeSessionId || !supportsAny) {
      setCheckpoints([]);
      setDriftFiles([]);
      return;
    }
    const client = getVerdorClient();
    if (typeof client.listTurnCheckpoints !== 'function') {
      return;
    }
    let cancelled = false;
    setLoadingList(true);
    setErrorNotice(null);
    void client
      .listTurnCheckpoints({
        sessionId: activeSessionId,
        includeFileList: false,
        summaryOnly: true,
      })
      .then((resp) => {
        if (cancelled) return;
        const ordered = [...(resp.checkpoints ?? [])].reverse();
        setCheckpoints(ordered);
        if (resp.hasExternalUncommittedDrift) {
          setDriftFiles(resp.externalDriftFiles ?? []);
        } else {
          setDriftFiles([]);
        }
        // 若正在审阅的轮次因回退已移出活跃检查点，立即通知宿主关闭对应 Diff Sheet，避免重打 NOT_FOUND。
        const currentDiff = activeDiffTargetRef.current;
        if (currentDiff && !ordered.some((item) => item.turnId === currentDiff.turnId)) {
          onActiveDiffInvalidatedRef.current?.();
        }
        setInlineFileKey((prev) =>
          prev && !ordered.some((item) => item.turnId === prev.turnId) ? null : prev,
        );
        // 若用户已展开某轮且触发刷新，自动仅刷新当前展开的那一轮明细。
        const curExpanded = expandedTurnIdRef.current;
        if (curExpanded) {
          const target = ordered.find((item) => item.turnId === curExpanded);
          if (!target) {
            setExpandedTurnId(null);
          } else if (target.canRollbackFiles && !target.statsComputed) {
            void loadTurnDetail(curExpanded, true);
          }
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setErrorNotice({ error: err, action: t('git.checkpoints.loadListFailed') });
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingList(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeSessionId, checkpointRevision, committedTurns.length, loadTurnDetail, supportsAny, t]);

  // 切换会话时重置展开态、搜索词与按需内联差异，保证每次进入均默认保持紧凑收拢列表。
  React.useEffect(() => {
    setExpandedTurnId(null);
    setInlineFileKey(null);
    setSearchQuery('');
  }, [activeSessionId]);

  // 响应来自对话时间轴「预览变更」的聚焦跳转，消费后立即清零并按需拉取目标轮次明细。
  React.useEffect(() => {
    if (selectedCheckpointTurnId) {
      setExpandedTurnId(selectedCheckpointTurnId);
      setInlineFileKey(null);
      useWorkspaceStore.setState({ selectedCheckpointTurnId: null });
      void loadTurnDetail(selectedCheckpointTurnId);
    }
  }, [loadTurnDetail, selectedCheckpointTurnId]);

  // 仅当无外置 Sheet 宿主且用户主动点选某个文件/全部差异时，才按需拉取内联 Diff。
  React.useEffect(() => {
    if (onOpenFileDiff || !activeSessionId || !inlineFileKey || !supportsFiles) {
      setDiffText('');
      setDiffTruncated(false);
      setDiffBinary(false);
      return;
    }
    const client = getVerdorClient();
    if (typeof client.getTurnCheckpointDiff !== 'function') {
      return;
    }
    let cancelled = false;
    setLoadingDiff(true);
    void client
      .getTurnCheckpointDiff({
        sessionId: activeSessionId,
        turnId: inlineFileKey.turnId,
        mountKey: inlineFileKey.mountKey,
        relativePath: inlineFileKey.path,
        contextLines: 3,
      })
      .then((resp) => {
        if (cancelled) return;
        setDiffText(resp.unifiedDiff ?? '');
        setDiffTruncated(Boolean(resp.truncated));
        setDiffBinary(Boolean(resp.isBinary));
      })
      .catch((err) => {
        if (cancelled) return;
        setDiffText('');
        setErrorNotice({ error: err, action: t('git.checkpoints.loadDiffFailed') });
      })
      .finally(() => {
        if (!cancelled) setLoadingDiff(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeSessionId, checkpointRevision, inlineFileKey, onOpenFileDiff, supportsFiles, t]);

  const undoCount = session?.undoCount ?? checkpoints.length;
  const redoCount = session?.redoCount ?? 0;
  const rollingBackRef = React.useRef(false);

  const executeRollbackAction = React.useCallback(
    async (
      params: { targetTurnId?: string; steps?: number; mode: RollbackMode },
      force = false,
      triggerKind: 'undo' | 'rollback' = 'rollback',
    ) => {
      if (!activeSessionId || !isIdle || rollingBackRef.current) return;
      rollingBackRef.current = true;
      setBusyAction(triggerKind);
      setErrorNotice(null);
      try {
        const res = await rollbackSession({
          sessionId: activeSessionId,
          targetTurnId: params.targetTurnId,
          steps: params.steps,
          mode: params.mode,
          force,
        });
        const turns = Math.max(1, res.rolledBackTurns || 1);
        const files = res.restoredFilesCount ?? 0;
        const text =
          params.mode === 'ROLLBACK_MODE_FILES_ONLY'
            ? t('git.checkpoints.rollbackFilesDone', { files })
            : params.mode === 'ROLLBACK_MODE_CONVERSATION_AND_FILES'
              ? t('git.checkpoints.rollbackBothDone', { turns, files })
              : t('git.checkpoints.rollbackChatDone', { turns });
        useUiStore.getState().pushToast(text);
      } catch (err) {
        const reason = extractStructuredErrorReason(err);
        const msg = err instanceof Error ? err.message : String(err);
        if (
          !force &&
          params.mode !== 'ROLLBACK_MODE_CONVERSATION_ONLY' &&
          (reason === 'WORKSPACE_EXTERNAL_DRIFT' ||
            (!reason && (msg.includes('external edits') || msg.includes('外部手动修改'))))
        ) {
          setPendingDriftAction(params);
          return;
        }
        const presented = presentError(err, t('git.checkpoints.rollbackFailed'));
        setErrorNotice({ error: err, action: t('git.checkpoints.rollbackFailed') });
        useUiStore.getState().pushToast(presented.message, 'error');
      } finally {
        rollingBackRef.current = false;
        setBusyAction(null);
      }
    },
    [activeSessionId, isIdle, rollbackSession, t],
  );

  const handleQuickUndo = () => {
    const defaultMode: RollbackMode =
      supportsConv && supportsFiles
        ? 'ROLLBACK_MODE_CONVERSATION_AND_FILES'
        : supportsFiles
          ? 'ROLLBACK_MODE_FILES_ONLY'
          : 'ROLLBACK_MODE_CONVERSATION_ONLY';
    void executeRollbackAction({ steps: 1, mode: defaultMode }, false, 'undo');
  };

  const handleQuickRedo = async () => {
    if (!activeSessionId || !isIdle || rollingBackRef.current) return;
    rollingBackRef.current = true;
    setBusyAction('redo');
    setErrorNotice(null);
    try {
      const res = await redoSession({ sessionId: activeSessionId, steps: 1 });
      const turns = Math.max(1, res.redoneTurns || 1);
      const files = res.restoredFilesCount ?? 0;
      const text =
        res.redoneMode === 'ROLLBACK_MODE_FILES_ONLY'
          ? t('git.checkpoints.redoFilesDone', { files })
          : res.redoneMode === 'ROLLBACK_MODE_CONVERSATION_AND_FILES'
            ? t('git.checkpoints.redoBothDone', { turns, files })
            : t('git.checkpoints.redoChatDone', { turns });
      useUiStore.getState().pushToast(text);
    } catch (err) {
      const presented = presentError(err, t('git.checkpoints.redoFailed'));
      setErrorNotice({ error: err, action: t('git.checkpoints.redoFailed') });
      useUiStore.getState().pushToast(presented.message, 'error');
    } finally {
      rollingBackRef.current = false;
      setBusyAction(null);
    }
  };

  const handleConfirmForce = async () => {
    if (!pendingDriftAction || confirmingForce) return;
    setConfirmingForce(true);
    try {
      const action = pendingDriftAction;
      setPendingDriftAction(null);
      await executeRollbackAction(action, true, 'rollback');
    } finally {
      setConfirmingForce(false);
    }
  };

  const handleOpenDiff = (
    cp: TurnCheckpointSummary__Output,
    displayIndex: number,
    title: string,
    file?: CheckpointFileChange__Output,
  ) => {
    const mountKey = file?.mountKey ?? '';
    const mountAlias = file?.mountAlias ?? '';
    const path = file?.path ?? '';
    if (onOpenFileDiff && activeSessionId) {
      onOpenFileDiff({
        sessionId: activeSessionId,
        turnId: cp.turnId,
        displayIndex,
        title,
        mountKey,
        mountAlias,
        path,
        files: cp.files,
      });
      return;
    }
    setInlineFileKey((prev) =>
      prev && prev.turnId === cp.turnId && prev.mountKey === mountKey && prev.path === path
        ? null
        : { turnId: cp.turnId, mountKey, path },
    );
  };

  const handleToggleTurn = React.useCallback(
    (cp: TurnCheckpointSummary__Output) => {
      const isExpanded = expandedTurnId === cp.turnId;
      if (isExpanded) {
        setExpandedTurnId(null);
        setInlineFileKey(null);
        return;
      }
      setExpandedTurnId(cp.turnId);
      const hydrated = detailByTurnId[cp.turnId] ?? cp;
      if (hydrated.canRollbackFiles && !hydrated.statsComputed) {
        void loadTurnDetail(cp.turnId);
      }
    },
    [detailByTurnId, expandedTurnId, loadTurnDetail],
  );

  const visibleEntries = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return checkpoints
      .map((cp, revIdx) => {
        const effectiveCp = detailByTurnId[cp.turnId] ?? cp;
        const meta = turnPromptById.get(cp.turnId);
        const displayIndex = meta?.index ?? checkpoints.length - revIdx;
        const titleText =
          meta?.prompt ?? t('git.checkpoints.turnFallbackTitle', { index: displayIndex });
        const ts = Number(effectiveCp.createdUnixMs) || meta?.timestampUnixMs || 0;
        return {
          cp: effectiveCp,
          displayIndex,
          titleText,
          ts,
          isLatest: revIdx === 0,
        };
      })
      .filter((entry) => {
        if (!q) return true;
        return (
          entry.titleText.toLowerCase().includes(q) ||
          `#${entry.displayIndex}`.includes(q) ||
          entry.cp.turnId.toLowerCase().includes(q)
        );
      });
  }, [checkpoints, detailByTurnId, searchQuery, t, turnPromptById]);

  const filterPhase = searchQuery.trim()
    ? visibleEntries.length > 0
      ? 'filtered-results'
      : 'filtered-empty'
    : 'all';
  const listFilterBlurRef = useTransientLocalBlur<HTMLDivElement>(filterPhase, {
    radiusPx: 2.2,
    durationMs: 180,
    fromOpacity: 0.42,
  });

  return (
    <div
      data-slot="checkpoints-tab"
      className={cn('flex min-h-0 flex-1 flex-col overflow-hidden select-none', className)}
    >
      {/* 顶部工具带：与 GitHistoryView 紧凑顶栏保持相同边距、底线与搜索框规范 */}
      <div
        data-slot="checkpoints-toolbar"
        className="flex shrink-0 flex-col gap-1 border-b border-border/70 px-2 py-1"
      >
        <div className="flex h-6 min-w-0 items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate tabular-nums">
              {t('git.checkpoints.summaryCount', { count: undoCount })}
            </span>
            {redoCount > 0 ? (
              <>
                <span aria-hidden="true" className="opacity-45">·</span>
                <span className="shrink-0 tabular-nums">
                  {t('git.checkpoints.redoCount', { count: redoCount })}
                </span>
              </>
            ) : null}
            {driftFiles.length > 0 ? (
              <span
                data-slot="checkpoints-external-drift-indicator"
                title={t('git.checkpoints.driftHint', { count: driftFiles.length })}
                aria-label={t('git.checkpoints.driftHint', { count: driftFiles.length })}
                className="inline-flex shrink-0 items-center text-amber"
              >
                <AlertCircle className="size-3" strokeWidth={1.75} aria-hidden="true" />
              </span>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              data-slot="checkpoints-quick-undo-btn"
              disabled={!isIdle || !supportsAny || undoCount === 0 || busyAction !== null}
              title={t('git.checkpoints.undoTitle')}
              onClick={handleQuickUndo}
              className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
            >
              {busyAction === 'undo' ? (
                <Loader2 className="size-3 animate-spin" strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <Undo2 className="size-3" strokeWidth={1.75} aria-hidden="true" />
              )}
              <span>{t('git.checkpoints.undoBtn')}</span>
            </button>
            <button
              type="button"
              data-slot="checkpoints-quick-redo-btn"
              disabled={!isIdle || !supportsAny || redoCount === 0 || busyAction !== null}
              title={t('git.checkpoints.redoTitle')}
              onClick={() => void handleQuickRedo()}
              className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
            >
              {busyAction === 'redo' ? (
                <Loader2 className="size-3 animate-spin" strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <Redo2 className="size-3" strokeWidth={1.75} aria-hidden="true" />
              )}
              <span>{t('git.checkpoints.redoBtn')}</span>
            </button>
          </div>
        </div>

        {supportsAny && checkpoints.length > 0 ? (
          <GitTimelineSearchInput
            value={searchQuery}
            onChange={setSearchQuery}
            onClear={() => setSearchQuery('')}
            placeholder={t('git.checkpoints.searchPlaceholder')}
            ariaLabel={t('git.checkpoints.searchAria')}
            clearLabel={t('common:actions.clearSearch')}
            inputDataSlot="checkpoints-search-input"
            clearDataSlot="checkpoints-search-clear"
          />
        ) : null}
      </div>

      {!supportsAny ? (
        <div
          role="status"
          className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-8 text-center text-xs text-muted-foreground"
        >
          <AlertCircle className="size-5 text-amber/80" strokeWidth={1.75} aria-hidden="true" />
          <p>{t('git.checkpoints.unsupported')}</p>
        </div>
      ) : loadingList && checkpoints.length === 0 ? (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-1 items-center justify-center gap-2 px-4 py-8 text-xs text-muted-foreground"
        >
          <Loader2 className="size-3.5 spin-slow text-emphasis" strokeWidth={1.75} aria-hidden="true" />
          <span>{t('git.checkpoints.loading')}</span>
        </div>
      ) : checkpoints.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-1.5 px-4 py-8 text-center text-xs text-muted-foreground">
          <History className="size-5 opacity-55" strokeWidth={1.75} aria-hidden="true" />
          <p className="font-medium text-foreground/85">
            {activeSessionId ? t('git.checkpoints.emptySession') : t('git.checkpoints.emptyNoSession')}
          </p>
          <p className="max-w-[230px] text-[11px] leading-relaxed text-muted-foreground/85">
            {t('git.checkpoints.emptyDesc')}
          </p>
        </div>
      ) : (
        <div
          ref={listFilterBlurRef}
          onMouseLeave={listHoverPlate.hide}
          data-slot="checkpoints-list-scroll"
          aria-label={t('git.checkpoints.listAria')}
          className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden"
        >
          {errorNotice ? (
            <div
              role="alert"
              className="mx-2 mt-1.5 rounded-md bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive"
            >
              <ErrorMessage error={errorNotice.error} action={errorNotice.action} />
            </div>
          ) : null}

          {visibleEntries.length === 0 ? (
            <div
              data-slot="checkpoints-empty-search"
              className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-8 text-center text-xs text-muted-foreground"
            >
              <History className="size-5 opacity-55" strokeWidth={1.75} aria-hidden="true" />
              <p>{t('git.checkpoints.noMatchingTurns')}</p>
            </div>
          ) : (
            <div ref={listHoverPlate.containerRef} className="relative">
              <div
                ref={listHoverPlate.plateRef}
                data-slot="checkpoints-hover-plate"
                aria-hidden="true"
                className={GIT_TIMELINE_HOVER_PLATE_CLASS}
              />
              {visibleEntries.map((entry, idx) => {
                const { cp, displayIndex, titleText, ts, isLatest } = entry;
                const relativeTime =
                  ts > 0 ? formatRelativeTimeIntl(ts, { locale, style: 'short' }) : '';
                const isExpanded = expandedTurnId === cp.turnId;
                const isFirst = idx === 0;
                const isLast = idx === visibleEntries.length - 1;
                const isLoadingThisDetail = loadingDetailTurnId === cp.turnId;
                const thisDetailError = detailErrorByTurnId[cp.turnId] ?? null;

                // 列表概览期优先展示 SQLite 持久化的本轮变更统计；点选加载详情后切换为实时累计统计。
                const displayFileCount = cp.statsComputed
                  ? cp.cumulativeFilesChanged || cp.files.length
                  : cp.turnFilesChanged;
                const displayAdditions = cp.statsComputed
                  ? cp.cumulativeAdditions
                  : cp.turnAdditions;
                const displayDeletions = cp.statsComputed
                  ? cp.cumulativeDeletions
                  : cp.turnDeletions;
                const hasKnownFileChanges = displayFileCount > 0;
                const canBoth = cp.canRollbackConversation && cp.canRollbackFiles && isIdle;
                const canChat = cp.canRollbackConversation && isIdle;
                const canFile = cp.canRollbackFiles && isIdle;
                const isActiveTurnSheet = activeDiffTarget?.turnId === cp.turnId;

                const graphLayout = buildLinearTimelineGraphLayout({
                  hasPrev: !isFirst,
                  hasNext: !isLast || isExpanded,
                  colorSlot: 0,
                  isHollow: !cp.canRollbackFiles,
                });

                return (
                  <div
                    key={cp.turnId}
                    data-slot="checkpoint-card"
                    data-turn-id={cp.turnId}
                    data-expanded={isExpanded ? 'true' : 'false'}
                    className="relative"
                  >
                    <ContextMenu.Root>
                      <ContextMenu.Trigger
                        render={
                          <div
                            role="button"
                            tabIndex={0}
                            data-slot="checkpoint-row"
                            aria-expanded={isExpanded}
                            style={{ height: `${GIT_TIMELINE_COMPACT_ROW_HEIGHT}px` }}
                            onPointerEnter={(event) => listHoverPlate.moveTo(event.currentTarget)}
                            onClick={() => handleToggleTurn(cp)}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault();
                                handleToggleTurn(cp);
                              }
                            }}
                            className={cn(
                              GIT_TIMELINE_ROW_BASE_CLASS,
                              (isExpanded || isActiveTurnSheet) && 'bg-emphasis/12 text-foreground',
                            )}
                          />
                        }
                      >
                        <GitTimelineCompactRowContent
                          graph={
                            <CommitGraphSvg
                              layout={graphLayout}
                              width={GIT_TIMELINE_SINGLE_LANE_WIDTH}
                              rowHeight={GIT_TIMELINE_COMPACT_ROW_HEIGHT}
                              isHead={isLatest}
                              dataSlot="checkpoint-graph-svg"
                            />
                          }
                          leadingBadges={
                            isLatest ? (
                              <GitTimelineBadge tone="head">
                                {t('git.checkpoints.latestBadge')}
                              </GitTimelineBadge>
                            ) : null
                          }
                          title={titleText}
                          titleTooltip={titleText}
                          emphasized={isLatest || isExpanded || isActiveTurnSheet}
                          meta={
                            <>
                              <span className="shrink-0 font-mono tabular-nums text-foreground/75">
                                #{displayIndex}
                              </span>
                              {hasKnownFileChanges ? (
                                <>
                                  <span aria-hidden="true" className="opacity-50">·</span>
                                  <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                                    <span className="shrink-0 tabular-nums">
                                      {t('git.checkpoints.filesCount', { count: displayFileCount })}
                                    </span>
                                    {displayAdditions > 0 || displayDeletions > 0 ? (
                                      <span className="inline-flex shrink-0 items-center gap-1 font-mono tabular-nums">
                                        {displayAdditions > 0 ? (
                                          <span className="text-diff-add-fg">+{displayAdditions}</span>
                                        ) : null}
                                        {displayDeletions > 0 ? (
                                          <span className="text-diff-del-fg">-{displayDeletions}</span>
                                        ) : null}
                                      </span>
                                    ) : null}
                                  </span>
                                </>
                              ) : !cp.canRollbackFiles ? (
                                <>
                                  <span aria-hidden="true" className="opacity-50">·</span>
                                  <span className="shrink-0 text-muted-foreground/75">
                                    {t('git.checkpoints.chatOnly')}
                                  </span>
                                </>
                              ) : null}
                              {relativeTime ? (
                                <>
                                  <span aria-hidden="true" className="opacity-50">·</span>
                                  <span className="shrink-0 tabular-nums">{relativeTime}</span>
                                </>
                              ) : null}
                            </>
                          }
                        />
                      </ContextMenu.Trigger>

                      <ContextMenu.Portal>
                        <ContextMenu.Positioner
                          sideOffset={4}
                          collisionPadding={10}
                          className="z-[var(--z-popover)] outline-none"
                        >
                          <ContextMenu.Popup
                            data-slot="checkpoint-context-menu"
                            className="popover-glass verdor-baseui-popup min-w-[168px] rounded-lg border border-border p-1 text-[12px] text-popover-foreground shadow-[var(--shadow-menu)] outline-none select-none"
                          >
                            <ContextMenu.Item
                              onClick={() => handleToggleTurn(cp)}
                              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-foreground outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
                            >
                              <FileCode2 className="size-3.5 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
                              <span>
                                {isExpanded
                                  ? t('git.checkpoints.collapseDetails')
                                  : t('git.checkpoints.expandDetails')}
                              </span>
                            </ContextMenu.Item>
                            {cp.canRollbackFiles && supportsFiles ? (
                              <ContextMenu.Item
                                onClick={() => {
                                  if (!isExpanded) {
                                    setExpandedTurnId(cp.turnId);
                                    if (!cp.statsComputed) void loadTurnDetail(cp.turnId);
                                  }
                                  handleOpenDiff(cp, displayIndex, titleText);
                                }}
                                className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-foreground outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
                              >
                                <History className="size-3.5 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
                                <span>{t('git.checkpoints.viewAllDiff')}</span>
                              </ContextMenu.Item>
                            ) : null}
                            <ContextMenu.Separator className="my-1 h-px bg-border/80" />
                            <ContextMenu.Item
                              disabled={!canBoth}
                              onClick={() =>
                                void executeRollbackAction({
                                  targetTurnId: cp.turnId,
                                  mode: 'ROLLBACK_MODE_CONVERSATION_AND_FILES',
                                })
                              }
                              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-emphasis outline-none data-[disabled]:pointer-events-none data-[disabled]:opacity-40 data-[highlighted]:bg-accent"
                            >
                              <RotateCcw className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                              <span>{t('git.checkpoints.rollbackBoth')}</span>
                            </ContextMenu.Item>
                            <ContextMenu.Item
                              disabled={!canChat}
                              onClick={() =>
                                void executeRollbackAction({
                                  targetTurnId: cp.turnId,
                                  mode: 'ROLLBACK_MODE_CONVERSATION_ONLY',
                                })
                              }
                              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-foreground outline-none data-[disabled]:pointer-events-none data-[disabled]:opacity-40 data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
                            >
                              <MessageSquareText className="size-3.5 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
                              <span>{t('git.checkpoints.rollbackChatOnly')}</span>
                            </ContextMenu.Item>
                            <ContextMenu.Item
                              disabled={!canFile}
                              onClick={() =>
                                void executeRollbackAction({
                                  targetTurnId: cp.turnId,
                                  mode: 'ROLLBACK_MODE_FILES_ONLY',
                                })
                              }
                              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-foreground outline-none data-[disabled]:pointer-events-none data-[disabled]:opacity-40 data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
                            >
                              <FileCode2 className="size-3.5 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
                              <span>{t('git.checkpoints.rollbackFilesOnly')}</span>
                            </ContextMenu.Item>
                          </ContextMenu.Popup>
                        </ContextMenu.Positioner>
                      </ContextMenu.Portal>
                    </ContextMenu.Root>

                    {/* 展开态：复用同源泳道延续线 + 按需单轮明细懒加载 + 纯原地高斯模糊切态 */}
                    <VelvetCollapse open={isExpanded} lazyMount dataSlot="checkpoint-details-collapse">
                      <div
                        data-slot="checkpoint-details"
                        className="relative flex items-stretch gap-1.5 px-2 pb-1.5"
                      >
                        <CommitGraphContinuationRail
                          lane={0}
                          colorSlot={0}
                          width={GIT_TIMELINE_SINGLE_LANE_WIDTH}
                          continuesBelow={!isLast}
                        />
                        <ExpandedTurnDetailBody
                          cp={cp}
                          displayIndex={displayIndex}
                          titleText={titleText}
                          loadingDetail={isLoadingThisDetail}
                          detailError={thisDetailError}
                          supportsFiles={supportsFiles}
                          canBoth={canBoth}
                          canChat={canChat}
                          canFile={canFile}
                          busyAction={busyAction}
                          activeDiffTarget={activeDiffTarget}
                          hasExternalDiffHost={Boolean(onOpenFileDiff)}
                          inlineFileKey={inlineFileKey}
                          loadingDiff={loadingDiff}
                          diffText={diffText}
                          diffTruncated={diffTruncated}
                          diffBinary={diffBinary}
                          onRetryDetail={() => void loadTurnDetail(cp.turnId, true)}
                          onHoverRow={listHoverPlate.moveTo}
                          onOpenDiff={(file) => handleOpenDiff(cp, displayIndex, titleText, file)}
                          onRollback={(mode) =>
                            void executeRollbackAction({ targetTurnId: cp.turnId, mode })
                          }
                        />
                      </div>
                    </VelvetCollapse>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      <Dialog
        open={Boolean(pendingDriftAction)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !confirmingForce) {
            setPendingDriftAction(null);
          }
        }}
      >
        <DialogContent data-slot="checkpoints-drift-confirm-dialog" className="max-w-[440px]">
          <DialogHeader>
            <DialogTitle>{t('git.checkpoints.driftDialogTitle')}</DialogTitle>
            <DialogDescription>{t('git.checkpoints.driftDialogDesc')}</DialogDescription>
          </DialogHeader>
          {driftFiles.length > 0 ? (
            <div className="max-h-28 overflow-y-auto rounded-md border border-border/80 bg-muted/45 px-3 py-2 font-mono text-[11.5px] text-foreground select-text">
              {driftFiles.slice(0, 8).map((f) => (
                <div key={f} className="truncate py-0.5">
                  {f}
                </div>
              ))}
            </div>
          ) : null}
          <DialogFooter>
            <DialogClose render={<Button variant="ghost" size="sm" />}>
              {t('common:actions.cancel')}
            </DialogClose>
            <Button
              variant="default"
              size="sm"
              disabled={confirmingForce}
              onClick={() => void handleConfirmForce()}
            >
              {confirmingForce
                ? t('git.checkpoints.driftConfirming')
                : t('git.checkpoints.driftConfirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
CheckpointsTab.displayName = 'CheckpointsTab';
