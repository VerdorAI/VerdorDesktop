/**
 * `[Renderer]` 选中检查任务（GitHub Action Job / Check Run）的实时步骤进度与 ANSI 日志查看器。
 *
 * @remarks
 * 承接 `design/0078` 与 `spec/0007` / `spec/0008`：
 * - 通过 `useSduiDataSlice` 按选中节点懒加载 `pr:<slug>#<n>:check_log:<id>` / `run:<slug>#<id>:job_log:<jobId>` 切片；
 * - 运行中或等待归档期间以 5s 节拍前台条件轮询，终态后凭 `_pollMeta.stopped` 自动停轮询；
 * - 全出血无嵌套卡片工艺：去除内嵌圆角卡片与冗余「进行中」提示小卡，将每条执行步骤升级为可流畅伸缩的折叠项，
 *   直接在其内部展开对应的 ANSI 语义日志或起止时间详情，同时保留未归属日志、检查标注与 Markdown 摘要。
 *
 * @packageDocumentation
 */

import * as React from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownToLine,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  Info,
  Loader2,
  MinusCircle,
  RefreshCw,
  Search,
  Terminal,
  X,
  XCircle,
} from 'lucide-react';
import { VerdorMarkdown } from '@/components/markdown';
import { VelvetCollapse } from '@/components/ui/velvet-collapse';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  formatLocalizedDateTimeString,
  formatLocalizedLogTimeString,
} from '@/lib/formatIntl';
import { resolveEffectiveMotionMode } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import { useSduiDataSlice, type SduiActionHandler } from './context';
import { useSduiBlurTransition } from './SduiBlurTransition';
import type { SduiPollingConfig } from './pollingScheduler';
import {
  assignLogBlocksToSteps,
  formatByteSize,
  isSafeCheckHttpUrl,
  normalizeCheckLogData,
  parseActionLogDocument,
  resolveCheckLogTargetId,
  type AnsiSegment,
  type CheckBucket,
  type NormalizedCheckItem,
  type ParsedLogBlock,
  type ParsedLogLine,
} from './sduiCheckTypes';

// ==============================
// 导出实时日志查看器属性契约
// ==============================

/** {@link SduiCheckLogViewer} 组件属性。 */
export interface SduiCheckLogViewerProps {
  /** 当前选中的检查节点（为空时显示引导提示）。 */
  readonly selectedCheck: NormalizedCheckItem | null;
  /** 日志切片键前缀（如 `pr:owner/repo#12:check_log:`）。 */
  readonly logDataKeyPrefix?: string;
  /** 可选附加切片查询参数（跨仓透传 `repo`）。 */
  readonly dataParams?: Record<string, unknown>;
  /** 动作派发回调（用于打开外链）。 */
  readonly onAction?: SduiActionHandler;
}

// ==============================
// 私有语义配色与日志过滤辅助
// ==============================

const LIVE_JOB_LOG_POLLING: SduiPollingConfig = {
  enabled: true,
  intervalMs: 5_000,
  minIntervalMs: 5_000,
};

function resolveAnsiToneClass(segment: AnsiSegment): string {
  const toneCls = (() => {
    switch (segment.tone) {
      case 'destructive':
        return 'text-destructive';
      case 'amber':
        return 'text-[var(--verdor-amber)]';
      case 'success':
        return 'text-[var(--diff-add-fg)]';
      case 'lapis':
        return 'text-[var(--verdor-lapis)]';
      case 'review':
        return 'text-[var(--review)]';
      case 'muted':
        return 'text-muted-foreground';
      case 'default':
      default:
        return '';
    }
  })();
  return cn(toneCls, segment.bold && 'font-semibold', segment.dim && 'opacity-70');
}

function renderStatusIcon(
  bucket: CheckBucket,
  animateSpinner: boolean,
  sizeClass = 'size-3.5',
): React.ReactNode {
  switch (bucket) {
    case 'fail':
      return <XCircle className={cn(sizeClass, 'shrink-0 text-destructive')} strokeWidth={1.85} />;
    case 'pending':
      return (
        <Loader2
          className={cn(
            sizeClass,
            'shrink-0 text-[var(--verdor-amber)]',
            animateSpinner && 'spin-slow',
          )}
          strokeWidth={1.85}
        />
      );
    case 'skipped':
      return (
        <MinusCircle
          className={cn(sizeClass, 'shrink-0 text-muted-foreground')}
          strokeWidth={1.85}
        />
      );
    case 'pass':
    default:
      return (
        <CheckCircle2
          className={cn(sizeClass, 'shrink-0 text-[var(--diff-add-fg)]')}
          strokeWidth={1.85}
        />
      );
  }
}

function matchesLogLineFilter(
  line: ParsedLogLine,
  lowerQuery: string,
  errorsOnly: boolean,
): boolean {
  if (errorsOnly && line.level !== 'error' && line.level !== 'warning') {
    return false;
  }
  if (!lowerQuery) return true;
  return line.cleanText.toLowerCase().includes(lowerQuery);
}

function filterLogBlocks(
  blocks: readonly ParsedLogBlock[],
  lowerQuery: string,
  errorsOnly: boolean,
): { readonly blocks: readonly ParsedLogBlock[]; readonly matchCount: number } {
  if (!lowerQuery && !errorsOnly) {
    let total = 0;
    for (const blk of blocks) {
      total += blk.kind === 'line' ? 1 : blk.lines.length;
    }
    return { blocks, matchCount: total };
  }

  const next: ParsedLogBlock[] = [];
  let matchCount = 0;
  for (const block of blocks) {
    if (block.kind === 'line') {
      if (matchesLogLineFilter(block.line, lowerQuery, errorsOnly)) {
        next.push(block);
        matchCount += 1;
      }
    } else {
      const titleMatches =
        !errorsOnly && lowerQuery !== '' && block.title.toLowerCase().includes(lowerQuery);
      const matchedLines = titleMatches
        ? block.lines
        : block.lines.filter((ln) => matchesLogLineFilter(ln, lowerQuery, errorsOnly));
      if (matchedLines.length > 0 || titleMatches) {
        next.push({
          ...block,
          lines: matchedLines,
        });
        matchCount += matchedLines.length || 1;
      }
    }
  }
  return { blocks: next, matchCount };
}

function renderHighlightedText(text: string, query: string): React.ReactNode {
  if (!query) return text;
  const lower = text.toLowerCase();
  const needle = query.toLowerCase();
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  let idx = lower.indexOf(needle, cursor);
  let key = 0;
  while (idx >= 0) {
    if (idx > cursor) {
      parts.push(text.slice(cursor, idx));
    }
    parts.push(
      <mark
        key={key++}
        className="rounded-xs bg-[var(--verdor-amber)]/30 px-0.5 text-foreground"
      >
        {text.slice(idx, idx + query.length)}
      </mark>,
    );
    cursor = idx + query.length;
    idx = lower.indexOf(needle, cursor);
  }
  if (cursor < text.length) {
    parts.push(text.slice(cursor));
  }
  return parts;
}

// ==============================
// 导出实时日志查看器组件
// ==============================

/**
 * `[Renderer]` 渲染当前选中检查任务的无嵌套卡片可伸缩步骤列表、标注、Markdown 摘要与可过滤 ANSI 日志流。
 */
export const SduiCheckLogViewer: React.FC<SduiCheckLogViewerProps> = ({
  selectedCheck,
  logDataKeyPrefix,
  dataParams,
  onAction,
}) => {
  const { t, i18n } = useAppTranslation('rightSide');
  const activeLocale = i18n.language;
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  const allowAnimation = effectiveMotionMode !== 'reduced';

  const targetId = resolveCheckLogTargetId(selectedCheck);
  const logDataKey =
    logDataKeyPrefix && targetId ? `${logDataKeyPrefix}${targetId}` : undefined;

  const {
    data: rawLogSlice,
    loading,
    reload,
  } = useSduiDataSlice<unknown>(logDataKey, dataParams, {
    polling: logDataKey ? LIVE_JOB_LOG_POLLING : undefined,
  });

  const logData = React.useMemo(() => normalizeCheckLogData(rawLogSlice), [rawLogSlice]);
  const parsedLog = React.useMemo(
    () => parseActionLogDocument(logData?.rawLog ?? ''),
    [logData?.rawLog],
  );

  const [searchQuery, setSearchQuery] = React.useState('');
  const [errorsOnly, setErrorsOnly] = React.useState(false);
  const [showTimestamps, setShowTimestamps] = React.useState(false);
  const [followTail, setFollowTail] = React.useState(true);
  const [stepsCollapsed, setStepsCollapsed] = React.useState(false);
  const [annotationsCollapsed, setAnnotationsCollapsed] = React.useState(false);
  const [expandedSteps, setExpandedSteps] = React.useState<Readonly<Record<number, boolean>>>({});
  const [expandedGroups, setExpandedGroups] = React.useState<Readonly<Record<string, boolean>>>({});
  const [copiedLog, setCopiedLog] = React.useState(false);
  const copiedTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollContainerRef = React.useRef<HTMLDivElement | null>(null);

  const logPhase =
    parsedLog.blocks.length > 0 ? 'raw' : loading ? 'loading' : (logData?.logStatus ?? 'idle');
  const logTransitionKey = `${selectedCheck?.id ?? 'none'}::${logPhase}::${errorsOnly ? 'err' : 'all'}`;
  useSduiBlurTransition<HTMLDivElement>(logTransitionKey, {
    externalRef: scrollContainerRef,
    radiusPx: 2.5,
    yPx: 0,
    fromOpacity: 0.36,
    durationMs: 200,
  });

  React.useEffect(() => {
    return () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    };
  }, []);

  // 切换选中节点时重置局部筛选与折叠态，避免上个任务的搜索词隐藏新任务日志。
  React.useEffect(() => {
    setSearchQuery('');
    setErrorsOnly(false);
    setExpandedSteps({});
    setExpandedGroups({});
    setFollowTail(true);
  }, [selectedCheck?.id]);

  // 自动跟随日志末尾（仅在开启跟随时生效）。
  React.useEffect(() => {
    if (!followTail || !scrollContainerRef.current || !logData?.rawLog) return;
    const el = scrollContainerRef.current;
    el.scrollTop = el.scrollHeight;
  }, [followTail, logData?.rawLog, logData?.steps.length]);

  const trimmedQuery = searchQuery.trim();
  const lowerQuery = trimmedQuery.toLowerCase();
  const isFilterActive = Boolean(lowerQuery || errorsOnly);

  const effectiveSteps = React.useMemo(
    () =>
      logData && logData.steps.length > 0
        ? logData.steps
        : (selectedCheck?.steps ?? []),
    [logData, selectedCheck?.steps],
  );

  const logAssignment = React.useMemo(
    () => assignLogBlocksToSteps(effectiveSteps, parsedLog.blocks),
    [effectiveSteps, parsedLog.blocks],
  );

  const filteredStepLogs = React.useMemo(() => {
    const map = new Map<
      number,
      {
        readonly blocks: readonly ParsedLogBlock[];
        readonly matchCount: number;
        readonly rawLineCount: number;
        readonly errorCount: number;
        readonly warningCount: number;
      }
    >();
    let totalMatches = 0;
    for (const [stepNo, assigned] of logAssignment.byStepNumber.entries()) {
      const filtered = filterLogBlocks(assigned.blocks, lowerQuery, errorsOnly);
      map.set(stepNo, {
        blocks: filtered.blocks,
        matchCount: filtered.matchCount,
        rawLineCount: assigned.lineCount,
        errorCount: assigned.errorCount,
        warningCount: assigned.warningCount,
      });
      totalMatches += filtered.matchCount;
    }
    return { map, totalMatches };
  }, [errorsOnly, logAssignment.byStepNumber, lowerQuery]);

  const filteredUnassigned = React.useMemo(
    () => filterLogBlocks(logAssignment.unassignedBlocks, lowerQuery, errorsOnly),
    [errorsOnly, logAssignment.unassignedBlocks, lowerQuery],
  );

  const totalMatchCount = filteredStepLogs.totalMatches + filteredUnassigned.matchCount;

  const unassignedGroupIds = React.useMemo(
    () => filteredUnassigned.blocks.filter((b) => b.kind === 'group').map((b) => b.id),
    [filteredUnassigned.blocks],
  );

  const isStepOpen = React.useCallback(
    (stepNumber: number, stepBucket: CheckBucket): boolean => {
      if (Object.prototype.hasOwnProperty.call(expandedSteps, stepNumber)) {
        return expandedSteps[stepNumber];
      }
      const stepLogs = filteredStepLogs.map.get(stepNumber);
      if (isFilterActive) {
        return Boolean(stepLogs && stepLogs.matchCount > 0);
      }
      // 失败步骤或含报错日志的步骤默认展开，零点击直达故障细节。
      return stepBucket === 'fail' || Boolean(stepLogs && stepLogs.errorCount > 0);
    },
    [expandedSteps, filteredStepLogs.map, isFilterActive],
  );

  const toggleStep = React.useCallback((stepNumber: number, currentlyOpen: boolean) => {
    setExpandedSteps((prev) => ({ ...prev, [stepNumber]: !currentlyOpen }));
  }, []);

  const setAllStepsExpanded = React.useCallback(
    (expanded: boolean) => {
      const next: Record<number, boolean> = {};
      for (const st of effectiveSteps) {
        next[st.number] = expanded;
      }
      setExpandedSteps(next);
    },
    [effectiveSteps],
  );

  const isGroupOpen = React.useCallback(
    (block: Extract<ParsedLogBlock, { kind: 'group' }>): boolean => {
      if (Object.prototype.hasOwnProperty.call(expandedGroups, block.id)) {
        return expandedGroups[block.id];
      }
      return Boolean(lowerQuery || errorsOnly || block.errorCount > 0);
    },
    [errorsOnly, expandedGroups, lowerQuery],
  );

  const toggleGroup = React.useCallback((groupId: string, currentlyOpen: boolean) => {
    setExpandedGroups((prev) => ({ ...prev, [groupId]: !currentlyOpen }));
  }, []);

  const setAllUnassignedGroupsExpanded = React.useCallback(
    (expanded: boolean) => {
      const next: Record<string, boolean> = { ...expandedGroups };
      for (const gid of unassignedGroupIds) {
        next[gid] = expanded;
      }
      setExpandedGroups(next);
    },
    [expandedGroups, unassignedGroupIds],
  );

  const handleCopyLog = React.useCallback(async () => {
    const text = logData?.rawLog ?? '';
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedLog(true);
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => setCopiedLog(false), 1800);
    } catch {
      // 剪贴板不可用时静默忽略
    }
  }, [logData?.rawLog]);

  if (!selectedCheck) {
    return (
      <div
        data-slot="sdui-check-log-empty"
        className="flex min-h-0 flex-1 items-center justify-center px-4 py-8 text-center text-[12px] text-muted-foreground select-none"
      >
        {t('sdui.checks.selectJobHint')}
      </div>
    );
  }

  const effectiveBucket = logData?.bucket ?? selectedCheck.bucket;
  const effectiveName = logData?.name || selectedCheck.name;
  const effectiveWorkflow = logData?.workflowName || selectedCheck.workflowName;
  const effectiveDuration = logData?.duration || selectedCheck.duration;
  const effectiveRunner =
    logData?.runnerName ||
    logData?.labels[0] ||
    selectedCheck.runnerName ||
    selectedCheck.labels[0];
  const effectiveUrl = logData?.htmlUrl || selectedCheck.url;
  const completedStepsCount = effectiveSteps.filter((s) => s.status === 'completed').length;
  const hasRawLog = parsedLog.blocks.length > 0;
  const hasAnnotations = Boolean(logData && logData.annotations.length > 0);
  const hasOutput = Boolean(
    logData?.output && (logData.output.title || logData.output.summary || logData.output.text),
  );
  const showUnassignedLogSection =
    hasRawLog && (effectiveSteps.length === 0 || logAssignment.unassignedBlocks.length > 0);

  return (
    <section
      data-slot="sdui-check-log-viewer"
      data-check-id={selectedCheck.id}
      data-log-status={logData?.logStatus ?? (loading ? 'loading' : 'idle')}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
    >
      {/* 日志头栏：任务状态、名称、运行器、耗时 + 搜索/过滤/复制/外链 */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/50 px-3 py-1.5 select-none">
        <div className="flex min-w-0 items-center gap-2">
          {renderStatusIcon(effectiveBucket, allowAnimation, 'size-4')}
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-[12.5px] font-medium text-foreground">
              {effectiveName}
            </span>
            {effectiveWorkflow ? (
              <span className="hidden truncate rounded bg-muted/70 px-1.5 py-0.5 text-[10.5px] text-muted-foreground md:inline">
                {effectiveWorkflow}
              </span>
            ) : null}
            {effectiveRunner ? (
              <span
                title={`${t('sdui.checks.runnerLabel')}: ${effectiveRunner}`}
                className="hidden shrink-0 font-mono text-[10.5px] text-muted-foreground lg:inline"
              >
                {effectiveRunner}
              </span>
            ) : null}
            {effectiveDuration ? (
              <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                {effectiveDuration}
              </span>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1">
          {hasRawLog ? (
            <>
              <div className="relative flex items-center">
                <Search
                  className="pointer-events-none absolute left-2 size-3 text-muted-foreground"
                  strokeWidth={1.75}
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t('sdui.checks.searchLogPlaceholder')}
                  aria-label={t('sdui.checks.searchLogAria')}
                  className="h-6 w-[148px] rounded-md border border-border/60 bg-muted/30 pr-6 pl-6 text-[11px] text-foreground placeholder:text-muted-foreground/70 outline-none focus:border-ring select-text"
                />
                {searchQuery ? (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label={t('artifacts.filters.clearSearch')}
                    className="absolute right-1 inline-flex size-4 items-center justify-center rounded text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    <X className="size-3" strokeWidth={1.85} />
                  </button>
                ) : null}
              </div>

              {isFilterActive ? (
                <span className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
                  {t('sdui.checks.matchCount', { count: totalMatchCount })}
                </span>
              ) : null}

              <button
                type="button"
                aria-pressed={errorsOnly}
                onClick={() => setErrorsOnly((v) => !v)}
                className={cn(
                  'inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] tx-fast cursor-pointer',
                  errorsOnly
                    ? 'bg-destructive/15 font-medium text-destructive'
                    : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
              >
                <AlertCircle className="size-3" strokeWidth={1.8} />
                <span>{t('sdui.checks.errorsOnly')}</span>
                {parsedLog.errorCount > 0 ? (
                  <span className="font-mono text-[10px] tabular-nums">
                    {parsedLog.errorCount}
                  </span>
                ) : null}
              </button>

              <button
                type="button"
                aria-pressed={showTimestamps}
                onClick={() => setShowTimestamps((v) => !v)}
                title={t('sdui.checks.timestamps')}
                className={cn(
                  'inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] tx-fast cursor-pointer',
                  showTimestamps
                    ? 'bg-accent font-medium text-foreground'
                    : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
              >
                <Clock className="size-3" strokeWidth={1.75} />
                <span className="hidden xl:inline">{t('sdui.checks.timestamps')}</span>
              </button>

              <button
                type="button"
                aria-pressed={followTail}
                onClick={() => setFollowTail((v) => !v)}
                title={t('sdui.checks.followTail')}
                className={cn(
                  'inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] tx-fast cursor-pointer',
                  followTail
                    ? 'bg-accent font-medium text-foreground'
                    : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
              >
                <ArrowDownToLine className="size-3" strokeWidth={1.75} />
                <span className="hidden xl:inline">{t('sdui.checks.followTail')}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleCopyLog()}
                title={copiedLog ? t('sdui.checks.copiedLog') : t('sdui.checks.copyLog')}
                aria-label={t('sdui.checks.copyLog')}
                className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              >
                {copiedLog ? (
                  <Check className="size-3 text-emphasis" strokeWidth={1.85} />
                ) : (
                  <Copy className="size-3" strokeWidth={1.75} />
                )}
              </button>
            </>
          ) : null}

          {logDataKey ? (
            <button
              type="button"
              onClick={reload}
              aria-label={t('sdui.checks.refreshLogAria')}
              title={t('sdui.checks.refreshLogAria')}
              className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              <RefreshCw
                className={cn('size-3.5', loading && allowAnimation && 'spin-slow')}
                strokeWidth={1.75}
              />
            </button>
          ) : null}

          {effectiveUrl && isSafeCheckHttpUrl(effectiveUrl) && onAction ? (
            <button
              type="button"
              onClick={() => {
                void onAction({
                  actionId: 'open_check_url',
                  actionKind: 'open_link',
                  payloadJson: JSON.stringify({ url: effectiveUrl }),
                });
              }}
              aria-label={t('sdui.checks.openCheckAria', { name: effectiveName })}
              title={t('sdui.checks.openInWeb')}
              className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              <ExternalLink className="size-3.5" strokeWidth={1.75} />
            </button>
          ) : null}
        </div>
      </div>

      {/* 全出血无框主体滚动区（去除多余嵌套卡片与运行中提示小卡） */}
      <div
        ref={scrollContainerRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 28;
          if (!nearBottom && followTail) {
            setFollowTail(false);
          }
        }}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto"
      >
        {/* 仅对权限受限 / 日志过期 / 日志截断保留平铺发丝线说明条（绝不渲染运行中提示小卡） */}
        {logData?.logStatus === 'permission_required' ? (
          <div
            data-slot="sdui-check-log-banner"
            className="flex items-start gap-2 border-b border-border/50 bg-muted/20 px-3 py-2 text-[11.5px] text-muted-foreground select-none"
          >
            <AlertTriangle
              className="mt-0.5 size-3.5 shrink-0 text-[var(--verdor-amber)]"
              strokeWidth={1.85}
            />
            <span>{t('sdui.checks.permissionNotice')}</span>
          </div>
        ) : logData?.logStatus === 'expired' ? (
          <div
            data-slot="sdui-check-log-banner"
            className="flex items-start gap-2 border-b border-border/50 bg-muted/20 px-3 py-2 text-[11.5px] text-muted-foreground select-none"
          >
            <Info className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.85} />
            <span>{t('sdui.checks.expiredNotice')}</span>
          </div>
        ) : null}

        {logData?.truncated ? (
          <div
            data-slot="sdui-check-log-truncated-banner"
            className="flex items-center gap-2 border-b border-border/50 bg-muted/15 px-3 py-1.5 text-[11px] text-muted-foreground select-none"
          >
            <Info className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
            <span>
              {t('sdui.checks.truncatedNotice', { size: formatByteSize(logData.totalBytes) })}
            </span>
          </div>
        ) : null}

        {/* 1. 可伸缩执行步骤（展开后直接在内部呈现具体日志与步骤时间细节） */}
        {effectiveSteps.length > 0 ? (
          <div
            data-slot="sdui-check-steps-section"
            className="border-b border-border/50"
          >
            <div className="flex items-center justify-between gap-2 bg-muted/15 px-3 py-1.5 text-[11.5px] select-none">
              <button
                type="button"
                onClick={() => setStepsCollapsed((v) => !v)}
                aria-expanded={!stepsCollapsed}
                className="inline-flex min-w-0 items-center gap-1.5 font-medium text-foreground tx-fast cursor-pointer hover:text-emphasis"
              >
                <ChevronRight
                  className={cn(
                    'size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 ease-out',
                    !stepsCollapsed && 'rotate-90',
                  )}
                  strokeWidth={1.85}
                />
                <span>{t('sdui.checks.stepsHeading')}</span>
                <span className="font-mono text-[10.5px] font-normal text-muted-foreground tabular-nums">
                  {t('sdui.checks.stepsProgress', {
                    done: completedStepsCount,
                    total: effectiveSteps.length,
                  })}
                </span>
                {hasRawLog && logAssignment.hasAssignedLogs ? (
                  <span className="hidden font-mono text-[10.5px] font-normal text-muted-foreground/80 tabular-nums sm:inline">
                    · {t('sdui.checks.logLinesCount', { count: parsedLog.totalLines })}
                  </span>
                ) : null}
              </button>

              {!stepsCollapsed ? (
                <div className="inline-flex shrink-0 items-center gap-1 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setAllStepsExpanded(true)}
                    className="rounded px-1 py-0.5 text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                  >
                    {t('sdui.checks.expandAllGroups')}
                  </button>
                  <span className="text-border" aria-hidden="true">
                    /
                  </span>
                  <button
                    type="button"
                    onClick={() => setAllStepsExpanded(false)}
                    className="rounded px-1 py-0.5 text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                  >
                    {t('sdui.checks.collapseAllGroups')}
                  </button>
                </div>
              ) : null}
            </div>

            <VelvetCollapse open={!stepsCollapsed}>
              <ol className="divide-y divide-border/40 border-t border-border/40">
                {effectiveSteps.map((step) => {
                  const stepOpen = isStepOpen(step.number, step.bucket);
                  const stepLogInfo = filteredStepLogs.map.get(step.number);
                  const hasMatchedLines = Boolean(stepLogInfo && stepLogInfo.blocks.length > 0);
                  const dimmedByFilter = isFilterActive && !hasMatchedLines;
                  const startText = step.startedAt
                    ? formatLocalizedDateTimeString(step.startedAt, activeLocale)
                    : '';
                  const endText = step.completedAt
                    ? formatLocalizedDateTimeString(step.completedAt, activeLocale)
                    : '';

                  return (
                    <li
                      key={`${step.number}-${step.name}`}
                      data-sdui-check-step={step.number}
                      data-step-status={step.bucket}
                      data-step-expanded={stepOpen ? 'true' : 'false'}
                      className={cn(dimmedByFilter && 'opacity-65')}
                    >
                      <button
                        type="button"
                        aria-expanded={stepOpen}
                        onClick={() => toggleStep(step.number, stepOpen)}
                        className={cn(
                          'flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-[11.5px] tx-fast cursor-pointer select-none hover:bg-accent/45',
                          step.bucket === 'fail' && 'bg-destructive/8 hover:bg-destructive/12',
                          step.bucket === 'pending' && 'bg-accent/35',
                        )}
                      >
                        <div className="flex min-w-0 items-center gap-1.5">
                          <ChevronRight
                            className={cn(
                              'size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 ease-out',
                              stepOpen && 'rotate-90',
                            )}
                            strokeWidth={1.85}
                          />
                          <span className="w-4 shrink-0 text-right font-mono text-[10.5px] text-muted-foreground/65 tabular-nums">
                            {step.number}
                          </span>
                          {renderStatusIcon(step.bucket, allowAnimation, 'size-3.5')}
                          <span
                            className={cn(
                              'truncate',
                              step.bucket === 'fail'
                                ? 'font-medium text-destructive'
                                : step.bucket === 'skipped'
                                  ? 'text-muted-foreground'
                                  : 'text-foreground',
                            )}
                          >
                            {step.name}
                          </span>
                        </div>

                        <div className="flex shrink-0 items-center gap-2 font-mono text-[10.5px] text-muted-foreground tabular-nums">
                          {stepLogInfo && stepLogInfo.errorCount > 0 ? (
                            <span className="text-[10px] text-destructive">
                              {stepLogInfo.errorCount} err
                            </span>
                          ) : null}
                          {stepLogInfo && stepLogInfo.warningCount > 0 ? (
                            <span className="text-[10px] text-[var(--verdor-amber)]">
                              {stepLogInfo.warningCount} warn
                            </span>
                          ) : null}
                          {isFilterActive && stepLogInfo && stepLogInfo.matchCount > 0 ? (
                            <span className="text-[10px] text-emphasis">
                              {t('sdui.checks.matchCount', { count: stepLogInfo.matchCount })}
                            </span>
                          ) : null}
                          {step.duration ? <span>{step.duration}</span> : null}
                        </div>
                      </button>

                      <VelvetCollapse open={stepOpen} lazyMount>
                        <div
                          data-slot="sdui-check-step-details"
                          className="border-t border-border/35 bg-muted/15"
                        >
                          {hasMatchedLines && stepLogInfo ? (
                            <div
                              data-slot="sdui-check-log-lines"
                              className="overflow-x-auto py-1.5 font-mono text-[11.5px] leading-[1.55] select-text"
                            >
                              <LogBlocksView
                                blocks={stepLogInfo.blocks}
                                isGroupOpen={isGroupOpen}
                                onToggleGroup={toggleGroup}
                                showTimestamps={showTimestamps}
                                searchQuery={trimmedQuery}
                                locale={activeLocale}
                              />
                            </div>
                          ) : (
                            <div className="space-y-1 px-9 py-2 text-[11.5px] text-muted-foreground">
                              {startText ? (
                                <div className="font-mono text-[10.5px] text-muted-foreground/80 tabular-nums select-text">
                                  {endText
                                    ? t('sdui.checks.stepTimeRange', {
                                        start: startText,
                                        end: endText,
                                      })
                                    : t('sdui.checks.stepStartedAt', { time: startText })}
                                </div>
                              ) : null}
                              <div className="select-none">
                                {isFilterActive && stepLogInfo && stepLogInfo.rawLineCount > 0
                                  ? t('sdui.checks.stepNoMatchingLogs')
                                  : step.bucket === 'pending'
                                    ? t('sdui.checks.stepRunningLogsPending')
                                    : logData?.logStatus === 'pending_live'
                                      ? t('sdui.checks.stepArchiveLogsPending')
                                      : step.bucket === 'skipped'
                                        ? t('sdui.checks.stepSkippedDetail')
                                        : t('sdui.checks.stepNoLogs')}
                              </div>
                            </div>
                          )}
                        </div>
                      </VelvetCollapse>
                    </li>
                  );
                })}
              </ol>
            </VelvetCollapse>
          </div>
        ) : null}

        {/* 2. Check Run 文件行级标注（无嵌套卡片平铺呈现） */}
        {hasAnnotations && logData ? (
          <div
            data-slot="sdui-check-annotations-section"
            className="border-b border-border/50"
          >
            <button
              type="button"
              onClick={() => setAnnotationsCollapsed((v) => !v)}
              aria-expanded={!annotationsCollapsed}
              className="flex w-full items-center justify-between gap-2 bg-muted/15 px-3 py-1.5 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer select-none hover:bg-accent/40"
            >
              <span className="inline-flex items-center gap-1.5">
                <ChevronRight
                  className={cn(
                    'size-3.5 text-muted-foreground transition-transform duration-150 ease-out',
                    !annotationsCollapsed && 'rotate-90',
                  )}
                  strokeWidth={1.85}
                />
                <span>{t('sdui.checks.annotationsHeading')}</span>
              </span>
              <span className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
                {logData.annotations.length}
              </span>
            </button>
            <VelvetCollapse open={!annotationsCollapsed}>
              <div className="divide-y divide-border/40 border-t border-border/40">
                {logData.annotations.map((ann, idx) => (
                  <div key={idx} className="flex items-start gap-2 px-3 py-2 text-[11.5px]">
                    {ann.level === 'failure' ? (
                      <XCircle
                        className="mt-0.5 size-3.5 shrink-0 text-destructive"
                        strokeWidth={1.85}
                      />
                    ) : ann.level === 'warning' ? (
                      <AlertTriangle
                        className="mt-0.5 size-3.5 shrink-0 text-[var(--verdor-amber)]"
                        strokeWidth={1.85}
                      />
                    ) : (
                      <Info
                        className="mt-0.5 size-3.5 shrink-0 text-[var(--verdor-lapis)]"
                        strokeWidth={1.85}
                      />
                    )}
                    <div className="min-w-0 flex-1 space-y-0.5 select-text">
                      {ann.path ? (
                        <div className="font-mono text-[10.5px] text-muted-foreground">
                          {ann.path}
                          {ann.startLine ? `:${ann.startLine}` : ''}
                        </div>
                      ) : null}
                      {ann.title ? (
                        <div className="font-medium text-foreground">{ann.title}</div>
                      ) : null}
                      <p className="whitespace-pre-wrap break-words text-foreground/90">
                        {ann.message}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </VelvetCollapse>
          </div>
        ) : null}

        {/* 3. Check Run Markdown 摘要（对外部检查尤为重要，无外框平铺） */}
        {hasOutput && logData?.output ? (
          <div
            data-slot="sdui-check-output-section"
            className="border-b border-border/50 px-3 py-2.5"
          >
            <div className="mb-1.5 text-[11.5px] font-medium text-muted-foreground select-none">
              {logData.output.title || t('sdui.checks.outputHeading')}
            </div>
            <div className="select-text text-[12px]">
              <VerdorMarkdown
                profile="plugin-sdui"
                content={[logData.output.summary, logData.output.text].filter(Boolean).join('\n\n')}
              />
            </div>
          </div>
        ) : null}

        {/* 4. 其余未归属日志或无步骤结构时的全量原始日志（平铺无卡片框） */}
        {showUnassignedLogSection ? (
          <div data-slot="sdui-check-raw-log-section" className="flex flex-col">
            <div className="flex items-center justify-between gap-2 border-b border-border/40 bg-muted/15 px-3 py-1.5 text-[11.5px] text-muted-foreground select-none">
              <div className="inline-flex items-center gap-2">
                <span className="inline-flex items-center gap-1 font-medium text-foreground">
                  <Terminal className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
                  <span>
                    {effectiveSteps.length > 0 && logAssignment.hasAssignedLogs
                      ? t('sdui.checks.otherLogsHeading')
                      : t('sdui.checks.rawLogHeading')}
                  </span>
                </span>
                <span className="font-mono text-[10.5px] tabular-nums">
                  {t('sdui.checks.logLinesCount', {
                    count:
                      effectiveSteps.length > 0 && logAssignment.hasAssignedLogs
                        ? filteredUnassigned.matchCount
                        : parsedLog.totalLines,
                  })}
                </span>
                {effectiveSteps.length === 0 &&
                (parsedLog.errorCount > 0 || parsedLog.warningCount > 0) ? (
                  <span className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
                    {t('sdui.checks.errorAndWarningSummary', {
                      errors: parsedLog.errorCount,
                      warnings: parsedLog.warningCount,
                    })}
                  </span>
                ) : null}
              </div>

              {unassignedGroupIds.length > 0 ? (
                <div className="inline-flex items-center gap-1.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setAllUnassignedGroupsExpanded(true)}
                    className="rounded px-1 py-0.5 text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                  >
                    {t('sdui.checks.expandAllGroups')}
                  </button>
                  <span className="text-border" aria-hidden="true">
                    /
                  </span>
                  <button
                    type="button"
                    onClick={() => setAllUnassignedGroupsExpanded(false)}
                    className="rounded px-1 py-0.5 text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                  >
                    {t('sdui.checks.collapseAllGroups')}
                  </button>
                </div>
              ) : null}
            </div>

            {filteredUnassigned.blocks.length === 0 ? (
              effectiveSteps.length === 0 ? (
                <div className="px-3 py-6 text-center text-[12px] text-muted-foreground select-none">
                  {t('sdui.checks.noMatchingLogLines')}
                </div>
              ) : null
            ) : (
              <div
                data-slot="sdui-check-log-lines"
                className="overflow-x-auto py-1.5 font-mono text-[11.5px] leading-[1.55] select-text"
              >
                <LogBlocksView
                  blocks={filteredUnassigned.blocks}
                  isGroupOpen={isGroupOpen}
                  onToggleGroup={toggleGroup}
                  showTimestamps={showTimestamps}
                  searchQuery={trimmedQuery}
                  locale={activeLocale}
                />
              </div>
            )}
          </div>
        ) : isFilterActive && hasRawLog && totalMatchCount === 0 ? (
          <div className="px-3 py-6 text-center text-[12px] text-muted-foreground select-none">
            {t('sdui.checks.noMatchingLogLines')}
          </div>
        ) : !hasRawLog && loading && effectiveSteps.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-8 text-[12px] text-muted-foreground select-none">
            <Loader2
              className={cn('size-3.5', allowAnimation && 'spin-slow')}
              strokeWidth={1.85}
            />
            <span>{t('sdui.checks.loadingLog')}</span>
          </div>
        ) : !hasRawLog && !hasOutput && !hasAnnotations && logData?.logStatus === 'unavailable' ? (
          <div className="px-3 py-6 text-center text-[12px] text-muted-foreground select-none">
            {t('sdui.checks.unavailableNotice')}
          </div>
        ) : !hasRawLog && !hasOutput && !hasAnnotations && effectiveSteps.length === 0 ? (
          <div className="px-3 py-6 text-center text-[12px] text-muted-foreground select-none">
            {t('sdui.checks.noLogLines')}
          </div>
        ) : null}
      </div>
    </section>
  );
};

// ==============================
// 私有日志块集合与单行 ANSI 渲染组件
// ==============================

interface LogBlocksViewProps {
  readonly blocks: readonly ParsedLogBlock[];
  readonly isGroupOpen: (block: Extract<ParsedLogBlock, { kind: 'group' }>) => boolean;
  readonly onToggleGroup: (groupId: string, currentlyOpen: boolean) => void;
  readonly showTimestamps: boolean;
  readonly searchQuery: string;
  readonly locale: string;
}

const LogBlocksView: React.FC<LogBlocksViewProps> = ({
  blocks,
  isGroupOpen,
  onToggleGroup,
  showTimestamps,
  searchQuery,
  locale,
}) => (
  <>
    {blocks.map((block) => {
      if (block.kind === 'line') {
        return (
          <LogLineRow
            key={block.id}
            line={block.line}
            showTimestamps={showTimestamps}
            searchQuery={searchQuery}
            locale={locale}
          />
        );
      }
      const open = isGroupOpen(block);
      return (
        <div
          key={block.id}
          data-sdui-log-group={block.id}
          className="border-y border-border/30 first:border-t-0 last:border-b-0"
        >
          <button
            type="button"
            aria-expanded={open}
            onClick={() => onToggleGroup(block.id, open)}
            className={cn(
              'flex w-full items-center justify-between gap-2 px-3 py-1 text-left tx-fast cursor-pointer select-none hover:bg-accent/50',
              block.errorCount > 0 && 'bg-destructive/8',
            )}
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <ChevronRight
                className={cn(
                  'size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 ease-out',
                  open && 'rotate-90',
                )}
                strokeWidth={1.85}
              />
              <span className="truncate font-sans text-[11.5px] font-medium text-foreground">
                {block.title}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-2 font-mono text-[10px] text-muted-foreground tabular-nums">
              {block.errorCount > 0 ? (
                <span className="text-destructive">{block.errorCount} err</span>
              ) : null}
              {block.warningCount > 0 ? (
                <span className="text-[var(--verdor-amber)]">{block.warningCount} warn</span>
              ) : null}
              <span>{block.lines.length}</span>
            </span>
          </button>
          <VelvetCollapse open={open} lazyMount>
            <div className="border-t border-border/30 bg-background/40 py-0.5">
              {block.lines.map((ln) => (
                <LogLineRow
                  key={ln.lineNo}
                  line={ln}
                  showTimestamps={showTimestamps}
                  searchQuery={searchQuery}
                  locale={locale}
                />
              ))}
            </div>
          </VelvetCollapse>
        </div>
      );
    })}
  </>
);

interface LogLineRowProps {
  readonly line: ParsedLogLine;
  readonly showTimestamps: boolean;
  readonly searchQuery: string;
  readonly locale: string;
}

const LogLineRow = React.memo<LogLineRowProps>(function LogLineRow({
  line,
  showTimestamps,
  searchQuery,
  locale,
}) {
  if (line.level === 'omitted') {
    return (
      <div className="my-1 border-y border-dashed border-border/60 bg-muted/30 px-3 py-1 text-center text-[11px] text-muted-foreground select-none">
        {line.cleanText}
      </div>
    );
  }

  return (
    <div
      data-log-level={line.level}
      className={cn(
        'flex items-start gap-2 px-3 py-[1px] hover:bg-accent/35',
        line.level === 'error' && 'bg-destructive/10 text-destructive',
        line.level === 'warning' && 'bg-[var(--verdor-amber)]/10',
      )}
    >
      <span className="w-8 shrink-0 text-right text-[10.5px] text-muted-foreground/55 tabular-nums select-none">
        {line.lineNo}
      </span>
      {showTimestamps && (line.timestampIso || line.timestamp) ? (
        <span className="shrink-0 text-[10.5px] text-muted-foreground/70 tabular-nums select-none">
          {formatLocalizedLogTimeString(line.timestampIso, locale, line.timestamp)}
        </span>
      ) : null}
      <span
        className={cn(
          'min-w-0 flex-1 whitespace-pre-wrap break-all',
          line.level === 'command' && 'text-[var(--verdor-lapis)]',
          line.level === 'debug' && 'text-muted-foreground/75',
        )}
      >
        {line.segments.length === 0
          ? ' '
          : line.segments.map((seg, idx) => (
              <span key={idx} className={resolveAnsiToneClass(seg)}>
                {renderHighlightedText(seg.text, searchQuery)}
              </span>
            ))}
      </span>
    </div>
  );
});
