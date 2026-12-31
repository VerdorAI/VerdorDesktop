/**
 * `[Renderer]` 幽篁单任务保活终端视口组件（`@xterm/xterm` 容器、只读横幅、历史向上补拉与内置搜索栏）。
 *
 * @remarks
 * 遵循 `design/0012`（可选大屏与 Keep-Alive 保活）、`design/0081`（只读历史分片重放与截断提示）、
 * `research/0007`（`@xterm/xterm` 离屏保留机制）及 `spec/0008`（语义 Token 与内容区 `select-text`）。
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  History,
  MessageSquareQuote,
  Play,
  Plus,
  X,
} from 'lucide-react';
import {
  inferTaskCategory,
  inferTaskLogFormat,
  isTaskStatusTerminal,
  resolveTaskCapabilities,
  type BackgroundTaskSummary__Output,
  type TaskCapabilities__Output,
} from '@shared/types/index';
import {
  ControlStatusPill,
  type ControlStatusPillAction,
} from '@/components/ui/ControlStatusPill';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { presentError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { useKeepAliveXterm } from './useKeepAliveXterm';
import {
  formatXtermNonRunningBanner,
  ViewportClaimBar,
} from './ViewportClaimBar';
import { VERDOR_XTERM_THEMES } from './xtermThemes';

// ==============================
// 导出属性与命令式句柄契约
// ==============================

/** 通过 {@link XtermViewportProps.onMountHandle} 向父容器暴露的命令式终端句柄。 */
export interface XtermViewportHandle {
  /** 清空当前终端可视区域与卷动缓冲。 */
  clear: () => void;
  /** 读取终端缓冲末尾最多 `maxLines` 行纯文本及当前总行数（供快捷引用至输入舱）。 */
  readTailLines: (maxLines?: number) => { totalLines: number; text: string };
}

/** {@link XtermViewport} 组件属性。 */
export interface XtermViewportProps {
  /** 待承载的后台任务或终端摘要。 */
  task: BackgroundTaskSummary__Output;
  /** 可选显式绑定的目标设备节点 ID（如设置弹窗跨节点认证终端）；省略时跟随终端活跃节点。 */
  nodeId?: string;
  /** 槽位当前是否处于可见状态；为 `false` 时以 `display: none` 离屏保活并释放独占 WebGL 上下文。 */
  visible: boolean;
  /** 是否允许此视口向后端上报 `ResizePty`（上下分栏同看同一任务时由副分栏传 `false` 防止震荡）。 @defaultValue true */
  allowRemoteResize?: boolean;
  /** 是否启用独占 WebGL 渲染加速；内嵌模式默认 `false`（P0-11）。 */
  enableWebgl?: boolean;
  /** 是否处于内嵌轻量模式（抑制 `⌘F` 劫持并精简外框/底部重复胶囊，P0-11）。 @defaultValue false */
  embedded?: boolean;
  /** 视觉壳体模式（`'full'` 为右侧全尺寸终端，`'embedded'` 为内联卡片/抽屉轻量嵌入）。 @defaultValue 'full' */
  chromeMode?: 'full' | 'embedded';
  /** 当前网络连接与上下文是否允许附着实时输出流或拉取日志。 */
  canAttach: boolean;
  /** 可选预解析的任务能力位图；省略时按 `resolveTaskCapabilities(task, sessionWritable)` 派生。 */
  capabilities?: TaskCapabilities__Output;
  /** 面向用户的自然来源显示名（供只读横幅呈现）。 */
  sourceLabel?: string;
  /** 当前会话是否允许用户发送控制引导。 @defaultValue true */
  sessionWritable?: boolean;
  /** 向前加载更早日志的回调；省略时直调 `useTerminalStore.getState().loadEarlierHistory`。 */
  onLoadEarlierLogs?: (taskId: string) => void | Promise<unknown>;
  /** 可选显式覆写是否仍有更早日志可供向前补拉。 */
  hasMoreBefore?: boolean;
  /** 可选显式覆写是否正在向前加载更早日志。 */
  loadingEarlier?: boolean;
  /** 可选显式覆写日志是否已按单任务上限滚动截断。 */
  logTruncated?: boolean;
  /** 网络代理配置已变更且当前用户终端尚未继承最新配置（`design/0089`）。 */
  proxyStale?: boolean;
  /** 点击代理变更悬浮胶囊「新建终端」时的回调。 */
  onCreateTerminal?: () => void;
  /** 点击代理变更悬浮胶囊「忽略」时的回调。 */
  onDismissProxyStale?: () => void;
  /** 异常退出悬浮胶囊中点击「引用报错日志」的回调。 */
  onQuoteOutput?: () => void;
  /** 终态悬浮胶囊中点击「移除记录」的回调。 */
  onRemoveRecord?: () => void;
  /** 挂载与卸载命令式句柄 {@link XtermViewportHandle} 时的注册回调。 */
  onMountHandle?: (taskId: string, handle: XtermViewportHandle | null) => void;
}

// ==============================
// 导出保活终端视口组件
// ==============================

/** 一个任务对应一个常驻 DOM 槽位。隐藏时保留 scrollback、查找条件与流订阅。 */
export function XtermViewport({
  task,
  nodeId,
  visible,
  allowRemoteResize = true,
  enableWebgl,
  embedded = false,
  chromeMode = 'full',
  canAttach,
  capabilities: capabilitiesProp,
  sourceLabel = '',
  sessionWritable = true,
  onLoadEarlierLogs,
  hasMoreBefore: hasMoreBeforeProp,
  loadingEarlier: loadingEarlierProp,
  logTruncated: logTruncatedProp,
  proxyStale = false,
  onCreateTerminal,
  onDismissProxyStale,
  onQuoteOutput,
  onRemoveRecord,
  onMountHandle,
}: XtermViewportProps) {
  const { t } = useAppTranslation(['rightSide', 'common']);
  const { t: tSettings } = useAppTranslation('settings');
  const { taskId } = task;
  const cleanNodeId = (nodeId ?? '').trim();
  const focusedOrActiveConnNode = useConnectionStore(
    (state) => state.focusedNodeId || state.activeNodeId || 'default',
  );
  const selectFromTargetBucket = <T,>(
    state: ReturnType<typeof useTerminalStore.getState>,
    pick: (b: Pick<
      ReturnType<typeof useTerminalStore.getState>,
      | 'viewportOwners'
      | 'unlockedAgentTaskIds'
      | 'scrollPausedTaskIds'
      | 'searchOpenByTaskId'
      | 'historyByTaskId'
    >) => T,
  ): T => {
    if (cleanNodeId && cleanNodeId !== 'default') {
      const resolvedActive =
        state.activeNodeId && state.activeNodeId !== 'default'
          ? state.activeNodeId
          : focusedOrActiveConnNode;
      if (resolvedActive !== 'default' && resolvedActive !== cleanNodeId) {
        const scoped = state.byNode[cleanNodeId];
        if (scoped) return pick(scoped);
      }
    }
    return pick(state);
  };
  const owner = useTerminalStore(
    (state) => selectFromTargetBucket(state, (b) => b.viewportOwners[taskId]) ?? task.viewportOwnerClientId,
  );
  const unlocked = useTerminalStore((state) =>
    Boolean(selectFromTargetBucket(state, (b) => b.unlockedAgentTaskIds[taskId])),
  );
  const paused = useTerminalStore((state) =>
    Boolean(selectFromTargetBucket(state, (b) => b.scrollPausedTaskIds[taskId])),
  );
  const searchOpen = useTerminalStore((state) =>
    Boolean(selectFromTargetBucket(state, (b) => b.searchOpenByTaskId[taskId])),
  );
  const historyState = useTerminalStore((state) =>
    selectFromTargetBucket(state, (b) => b.historyByTaskId[taskId]),
  );
  const clientId = useConnectionStore((state) => state.connection.clientId);
  const theme = useUiStore((state) => state.resolvedTheme);
  const palette = useUiStore((state) => state.colorPalette);
  const codeFontFamily = useUiStore((state) => state.resolvedFonts.code);
  const codeFontSize = useUiStore((state) => state.resolvedFonts.codeFontSizePx);
  const codeFontRevision = useUiStore((state) => state.resolvedFonts.codeRevision);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [regex, setRegex] = useState(false);
  const [searchMessage, setSearchMessage] = useState('');
  const searchInput = useRef<HTMLInputElement>(null);
  const wasPaused = useRef(paused);

  const capabilities = capabilitiesProp ?? resolveTaskCapabilities(task, sessionWritable);
  const isReadOnly = !capabilities.canWriteInput && !capabilities.canResizeViewport;
  const isHistorical = isTaskStatusTerminal(task.status);
  const category = inferTaskCategory(task);
  const logFormat = inferTaskLogFormat(task);
  const ownsViewport = Boolean(clientId && owner === clientId);
  const agent = category === 'TASK_CATEGORY_AGENT_PTY';
  const running = task.status === 'TASK_STATUS_RUNNING';
  const canInput =
    canAttach &&
    running &&
    capabilities.canWriteInput &&
    ownsViewport &&
    (!agent || unlocked);

  const hasMoreBefore = hasMoreBeforeProp ?? Boolean(historyState?.hasMoreBefore);
  const loadingEarlier = loadingEarlierProp ?? Boolean(historyState?.loadingEarlier);
  const effectiveLogTruncated =
    logTruncatedProp ??
    Boolean(
      task.logTruncated ||
        (historyState?.loaded &&
          historyState.earliestAvailableOffset &&
          historyState.earliestAvailableOffset !== '0'),
    );

  const isEmbedded = Boolean(embedded || chromeMode === 'embedded');
  const effectiveEnableWebgl = enableWebgl ?? !isEmbedded;

  const terminal = useKeepAliveXterm({
    taskId,
    nodeId: cleanNodeId || undefined,
    visible,
    canAttach,
    ownsViewport,
    paused,
    theme,
    palette,
    fontFamily: codeFontFamily,
    fontSize: codeFontSize,
    fontRevision: codeFontRevision,
    cols: task.cols,
    rows: task.rows,
    canInput,
    canWriteInput: capabilities.canWriteInput,
    canResizeViewport: capabilities.canResizeViewport,
    allowRemoteResize,
    enableWebgl: effectiveEnableWebgl,
    embedded: isEmbedded,
    isReadOnly,
    taskCategory: category,
    taskStatus: task.status,
    taskLogFormat: logFormat,
    logSizeBytes: task.logSizeBytes,
    onInputError: setError,
  });

  useLayoutEffect(() => {
    if (visible && searchOpen) searchInput.current?.focus();
  }, [visible, searchOpen]);

  useLayoutEffect(() => {
    if (wasPaused.current && !paused) terminal.follow();
    wasPaused.current = paused;
  }, [paused, terminal]);

  useEffect(() => {
    if (!onMountHandle) return;
    onMountHandle(taskId, {
      clear: terminal.clear,
      readTailLines: terminal.readTailLines,
    });
    return () => {
      onMountHandle(taskId, null);
    };
  }, [onMountHandle, taskId, terminal.clear, terminal.readTailLines]);

  const handleLoadEarlier = () => {
    if (loadingEarlier) return;
    if (onLoadEarlierLogs) {
      void onLoadEarlierLogs(taskId);
    } else {
      void useTerminalStore.getState().loadEarlierHistory(taskId, undefined, cleanNodeId || undefined);
    }
  };

  const find = (
    value: string,
    direction: 'next' | 'prev',
    matchCase = caseSensitive,
    useRegex = regex,
    incremental = false,
  ) => {
    if (useRegex && value) {
      try {
        new RegExp(value);
      } catch {
        terminal.clearSearch();
        setSearchMessage(t('terminal.xterm.invalidRegex'));
        return;
      }
    }
    const found = terminal.search(value, direction, {
      caseSensitive: matchCase,
      regex: useRegex,
      incremental,
    });
    setSearchMessage(value && !found ? t('terminal.xterm.noMatches') : '');
  };

  const closeSearch = () => {
    useTerminalStore.getState().setSearchOpen(taskId, false, cleanNodeId || undefined);
    terminal.clearSearch();
    terminal.focus();
  };

  const showEmptyHistoryNotice =
    isHistorical &&
    Boolean(historyState?.loaded) &&
    (historyState?.chunks.length ?? 0) === 0 &&
    !terminal.hasOutput();

  const isFailedExit =
    task.status === 'TASK_STATUS_FAILED' ||
    (task.status === 'TASK_STATUS_EXITED' && task.hasExitCode && task.exitCode !== 0);
  const isAbnormalNonRunning =
    !running &&
    (isFailedExit ||
      task.status === 'TASK_STATUS_CANCELLED' ||
      task.status === 'TASK_STATUS_KILLED' ||
      task.status === 'TASK_STATUS_UNKNOWN');
  const showInteractiveClaimPill =
    canAttach && running && !isReadOnly && (!ownsViewport || agent);

  // 严格优先级仲裁：同屏底部至多浮现 1 条 ControlStatusPill（design/0012 v2）；内嵌模式隐藏内环边光防多层边框嵌套。
  const edgeGlowTone: 'amber' | 'primary' | 'destructive' | null = isEmbedded
    ? null
    : error || isFailedExit
      ? 'destructive'
      : showInteractiveClaimPill && !ownsViewport
        ? 'amber'
        : showInteractiveClaimPill && agent
          ? 'primary'
          : null;

  const renderBottomControlPill = () => {
    if (error) {
      return (
        <ControlStatusPill
          dataSlot="terminal-input-error-pill"
          tone="destructive"
          statusText={presentError(error).message}
          iconOnlyActions
          actions={[
            {
              id: 'dismiss-input-error',
              label: t('terminal.xterm.dismissInputError'),
              icon: <X className="size-3.5" strokeWidth={1.75} aria-hidden="true" />,
              onClick: () => setError(''),
            },
          ]}
        />
      );
    }

    if (isEmbedded) {
      return null;
    }

    if (showInteractiveClaimPill) {
      return (
        <ViewportClaimBar
          taskId={taskId}
          nodeId={cleanNodeId || undefined}
          ownsViewport={ownsViewport}
          agent={agent}
          unlocked={unlocked}
          dimensions={terminal.dimensions}
          capabilities={capabilities}
          sourceLabel={sourceLabel}
          isHistorical={isHistorical}
          statusReason={task.statusReason}
          logTruncated={effectiveLogTruncated}
        />
      );
    }

    if (isAbnormalNonRunning) {
      const actions: ControlStatusPillAction[] = [];
      if (isFailedExit && onQuoteOutput) {
        actions.push({
          id: 'quote-error-log',
          dataSlot: 'terminal-pill-quote-error',
          label: t('terminal.tab.quoteLog'),
          variant: 'primary',
          icon: <MessageSquareQuote className="size-3.5" strokeWidth={1.75} aria-hidden="true" />,
          onClick: onQuoteOutput,
        });
      }
      if (onRemoveRecord && isHistorical && !task.scheduleMeta?.automationId?.trim()) {
        actions.push({
          id: 'remove-record',
          dataSlot: 'terminal-pill-remove-record',
          label: t('terminal.tab.removeRecord'),
          icon: <X className="size-3.5" strokeWidth={1.75} aria-hidden="true" />,
          onClick: onRemoveRecord,
        });
      }
      return (
        <ControlStatusPill
          dataSlot="terminal-status-banner"
          tone={isFailedExit ? 'destructive' : 'neutral'}
          statusText={formatXtermNonRunningBanner(task, t)}
          iconOnlyActions
          actions={actions}
        />
      );
    }

    if (paused) {
      return (
        <ControlStatusPill
          dataSlot="terminal-scroll-paused-pill"
          tone="neutral"
          statusText={t('terminal.tab.scrollPausedStatus')}
          iconOnlyActions
          actions={[
            {
              id: 'resume-follow',
              dataSlot: 'terminal-pill-resume-follow',
              label: t('terminal.tab.resumeFollow'),
              variant: 'primary',
              icon: <Play className="size-3.5" strokeWidth={1.75} aria-hidden="true" />,
              onClick: () =>
                useTerminalStore.getState().toggleScrollPaused(taskId, cleanNodeId || undefined),
            },
          ]}
        />
      );
    }

    if (proxyStale) {
      const actions: ControlStatusPillAction[] = [];
      if (onCreateTerminal) {
        actions.push({
          id: 'new-terminal-proxy',
          label: t('terminal.tab.newUserTerminal'),
          variant: 'primary',
          icon: <Plus className="size-3.5" strokeWidth={1.85} aria-hidden="true" />,
          onClick: onCreateTerminal,
        });
      }
      if (onDismissProxyStale) {
        actions.push({
          id: 'dismiss-proxy-stale',
          dataSlot: 'terminal-proxy-stale-dismiss',
          label: t('common:actions.close', { defaultValue: 'Close' }),
          icon: <X className="size-3.5" strokeWidth={1.75} aria-hidden="true" />,
          onClick: onDismissProxyStale,
        });
      }
      return (
        <ControlStatusPill
          dataSlot="terminal-proxy-stale-notice"
          tone="agent_controlled"
          pulseDot={false}
          statusText={tSettings('sections.proxy.terminalStaleNotice')}
          iconOnlyActions
          actions={actions}
        />
      );
    }

    return null;
  };

  const bottomControlPill = renderBottomControlPill();

  const searchNavButtonClass =
    'inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring';

  return (
    <div
      data-terminal-task={taskId}
      data-readonly={isReadOnly ? 'true' : 'false'}
      data-edge-glow={edgeGlowTone ?? 'none'}
      className={cn(
        'relative h-full min-h-0 flex-col overflow-hidden',
        edgeGlowTone === 'amber' &&
          'shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--verdor-amber)_42%,transparent)]',
        edgeGlowTone === 'primary' &&
          'shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--emphasis)_38%,transparent)]',
        edgeGlowTone === 'destructive' &&
          'shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--destructive)_42%,transparent)]',
      )}
      style={{
        display: visible ? 'flex' : 'none',
        background: VERDOR_XTERM_THEMES[palette][theme].background,
      }}
      onKeyDown={(event) => {
        if (!searchOpen || event.key !== 'Escape' || event.metaKey || event.ctrlKey || event.altKey) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        closeSearch();
      }}
    >
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* 内边距收敛在外层包装盒，保证 terminal.host 零 padding，避免 @xterm/addon-fit 按 border-box 错算列数侵入滚动条槽 */}
        <div
          className={cn(
            'flex min-h-0 flex-1 overflow-hidden',
            isEmbedded ? 'pl-2.5 pr-1 pt-1.5' : 'pl-3 pr-1 pt-2.5',
            bottomControlPill ? 'pb-12' : isEmbedded ? 'pb-1.5' : 'pb-2.5',
            !isEmbedded && (hasMoreBefore || effectiveLogTruncated) && 'pt-10',
          )}
        >
          <div
            ref={terminal.host}
            data-slot="terminal-xterm-host"
            className="min-h-0 min-w-0 flex-1 overflow-hidden select-text"
          />
        </div>

        {/* 顶部居中轻量毛玻璃「加载更早日志」微胶囊（零占固定横幅行高；⌘F 打开时顺滑下移防重叠） */}
        {hasMoreBefore ? (
          <div
            data-slot="terminal-load-earlier"
            className={cn(
              'pointer-events-none absolute inset-x-3 z-[var(--z-local-float)] flex justify-center select-none',
              searchOpen ? 'top-12' : 'top-2.5',
            )}
          >
            <button
              type="button"
              disabled={loadingEarlier}
              onClick={handleLoadEarlier}
              className="pointer-events-auto inline-flex h-[26px] items-center gap-1.5 rounded-lg border border-border/80 bg-card/90 px-2.5 text-[11px] font-medium text-muted-foreground shadow-sm backdrop-blur-md tx-fast cursor-pointer hover:border-emphasis/45 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-55"
            >
              <History className="size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span>
                {loadingEarlier
                  ? t('terminal.tab.loadingEarlierLogs')
                  : t('terminal.tab.loadEarlierLogs')}
              </span>
            </button>
          </div>
        ) : effectiveLogTruncated ? (
          <div
            data-slot="terminal-log-truncated"
            className={cn(
              'pointer-events-none absolute inset-x-3 z-[var(--z-local-float)] flex justify-center select-none',
              searchOpen ? 'top-12' : 'top-2.5',
            )}
          >
            <span className="inline-flex h-[24px] items-center rounded-lg border border-border/70 bg-card/85 px-2.5 text-[10.5px] text-muted-foreground backdrop-blur-md">
              {t('terminal.tab.logTruncatedNotice')}
            </span>
          </div>
        ) : null}

        {showEmptyHistoryNotice ? (
          <div
            data-slot="terminal-empty-history"
            className="pointer-events-none absolute inset-0 flex items-center justify-center px-4 text-center text-xs text-muted-foreground select-none"
          >
            <span className="rounded-lg border border-border/70 bg-card/85 px-3 py-1.5 backdrop-blur-sm">
              {task.statusReason === 'log_evicted'
                ? t('terminal.tab.logEvictedNotice')
                : t('terminal.tab.noHistoryLogs')}
            </span>
          </div>
        ) : null}

        {/* 右上角 ⌘F 毛玻璃悬浮查找胶囊（内嵌模式禁用，避免与页面查找冲突） */}
        {!isEmbedded && searchOpen ? (
          <div
            role="search"
            aria-label={t('terminal.xterm.searchRegionAria')}
            className="popover-glass absolute right-2.5 top-2.5 z-[var(--z-local-float)] flex max-w-[calc(100%_-_1.25rem)] items-center gap-0.5 rounded-lg p-1 text-card-foreground select-none"
          >
            <input
              ref={searchInput}
              data-terminal-search
              aria-label={t('terminal.xterm.searchInputAria')}
              placeholder={t('terminal.xterm.searchPlaceholder')}
              value={query}
              className="h-6 w-32 min-w-14 flex-1 rounded-md bg-transparent px-2 text-xs text-foreground placeholder:text-muted-foreground/70 outline-none select-text"
              onChange={(event) => {
                setQuery(event.target.value);
                find(event.target.value, 'next', caseSensitive, regex, true);
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return;
                event.preventDefault();
                find(query, event.shiftKey ? 'prev' : 'next');
              }}
            />
            {searchMessage ? (
              <span role="status" className="px-1 text-[10.5px] text-muted-foreground whitespace-nowrap">
                {searchMessage}
              </span>
            ) : null}
            <button
              type="button"
              aria-label={t('terminal.xterm.caseSensitive')}
              title={t('terminal.xterm.caseSensitive')}
              aria-pressed={caseSensitive}
              onClick={() => {
                setCaseSensitive(!caseSensitive);
                find(query, 'next', !caseSensitive, regex, true);
              }}
              className={cn(
                'inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-md px-1 font-mono text-[10.5px] font-medium tx-fast cursor-pointer',
                caseSensitive
                  ? 'bg-emphasis/15 text-emphasis'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground',
              )}
            >
              Aa
            </button>
            <button
              type="button"
              aria-label={t('terminal.xterm.regex')}
              title={t('terminal.xterm.regex')}
              aria-pressed={regex}
              onClick={() => {
                setRegex(!regex);
                find(query, 'next', caseSensitive, !regex, true);
              }}
              className={cn(
                'inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-md px-1 font-mono text-[10.5px] font-medium tx-fast cursor-pointer',
                regex
                  ? 'bg-emphasis/15 text-emphasis'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground',
              )}
            >
              .*
            </button>
            <button
              type="button"
              aria-label={t('terminal.xterm.prevMatch')}
              title={t('terminal.xterm.prevMatch')}
              onClick={() => find(query, 'prev')}
              className={searchNavButtonClass}
            >
              <ChevronUp className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label={t('terminal.xterm.nextMatch')}
              title={t('terminal.xterm.nextMatch')}
              onClick={() => find(query, 'next')}
              className={searchNavButtonClass}
            >
              <ChevronDown className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label={t('terminal.xterm.closeSearch')}
              title={t('terminal.xterm.closeSearch')}
              onClick={closeSearch}
              className={searchNavButtonClass}
            >
              <X className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        ) : null}

        {/* 底部居中悬浮毛玻璃 ControlStatusPill */}
        {bottomControlPill ? (
          <div className="pointer-events-none absolute inset-x-3 bottom-3 z-[var(--z-local-float)] flex justify-center">
            <div className="pointer-events-auto max-w-full">{bottomControlPill}</div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
