/**
 * `[Renderer]` 幽篁单任务保活终端视口组件（`@xterm/xterm` 容器、只读横幅、历史向上补拉与内置搜索栏）。
 *
 * @remarks
 * 遵循 `design/0012`（可选大屏与 Keep-Alive 保活）、`design/0081`（只读历史分片重放与截断提示）、
 * `research/0007`（`@xterm/xterm` 离屏保留机制）及 `spec/0008`（语义 Token 与内容区 `select-text`）。
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, History, X } from 'lucide-react';
import {
  inferTaskCategory,
  inferTaskLogFormat,
  isTaskStatusTerminal,
  resolveTaskCapabilities,
  type BackgroundTaskSummary__Output,
  type TaskCapabilities__Output,
} from '@shared/types/index';
import { Button } from '@/components/ui/button';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { presentError } from '@/lib/presentError';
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
  canAttach,
  capabilities: capabilitiesProp,
  sourceLabel = '',
  sessionWritable = true,
  onLoadEarlierLogs,
  hasMoreBefore: hasMoreBeforeProp,
  loadingEarlier: loadingEarlierProp,
  logTruncated: logTruncatedProp,
  onMountHandle,
}: XtermViewportProps) {
  const { t } = useAppTranslation('rightSide');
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
    useTerminalStore.getState().setSearchOpen(taskId, false);
    terminal.clearSearch();
    terminal.focus();
  };

  const showEmptyHistoryNotice =
    isHistorical &&
    Boolean(historyState?.loaded) &&
    (historyState?.chunks.length ?? 0) === 0 &&
    !terminal.hasOutput();

  return (
    <div
      data-terminal-task={taskId}
      data-readonly={isReadOnly ? 'true' : 'false'}
      className="relative h-full min-h-0 flex-col"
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
      {(isReadOnly || (canAttach && running)) ? (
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
      ) : null}

      {hasMoreBefore ? (
        <div
          data-slot="terminal-load-earlier"
          className="flex shrink-0 items-center justify-center border-b border-border/70 bg-muted/35 px-2.5 py-0.5 select-none"
        >
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={loadingEarlier}
            onClick={handleLoadEarlier}
            className="h-6 gap-1.5 px-2 text-[11px] text-muted-foreground hover:text-foreground"
          >
            <History className="size-3" strokeWidth={1.75} aria-hidden="true" />
            <span>
              {loadingEarlier
                ? t('terminal.tab.loadingEarlierLogs')
                : t('terminal.tab.loadEarlierLogs')}
            </span>
          </Button>
        </div>
      ) : effectiveLogTruncated ? (
        <p
          data-slot="terminal-log-truncated"
          className="shrink-0 border-b border-border/70 bg-muted/35 px-2.5 py-1 text-[11px] text-muted-foreground select-none"
        >
          {t('terminal.tab.logTruncatedNotice')}
        </p>
      ) : null}

      {!running ? (
        <p
          data-slot="terminal-status-banner"
          className="shrink-0 border-b border-border bg-muted px-2.5 py-1 text-xs text-muted-foreground select-none"
        >
          {formatXtermNonRunningBanner(task, t)}
        </p>
      ) : null}

      {error ? (
        <div role="alert" className="flex items-center gap-2 bg-muted px-2 text-xs text-destructive select-none">
          <span className="min-w-0 flex-1 select-text">{presentError(error).message}</span>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t('terminal.xterm.dismissInputError')}
            onClick={() => setError('')}
          >
            <X />
          </Button>
        </div>
      ) : null}

      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <div ref={terminal.host} className="min-h-0 flex-1 overflow-hidden p-1.5 select-text" />
        {showEmptyHistoryNotice ? (
          <div
            data-slot="terminal-empty-history"
            className="pointer-events-none absolute inset-0 flex items-center justify-center px-4 text-center text-xs text-muted-foreground select-none"
          >
            <span className="rounded-md border border-border/70 bg-card/85 px-3 py-1.5">
              {task.statusReason === 'log_evicted'
                ? t('terminal.tab.logEvictedNotice')
                : t('terminal.tab.noHistoryLogs')}
            </span>
          </div>
        ) : null}
        {searchOpen ? (
          <div
            role="search"
            aria-label={t('terminal.xterm.searchRegionAria')}
            className="absolute right-1 top-1 z-[2] flex max-w-[calc(100%_-_0.5rem)] flex-wrap items-center gap-0.5 rounded-lg border border-border bg-card p-1 text-card-foreground shadow-sm select-none"
          >
            <input
              ref={searchInput}
              data-terminal-search
              aria-label={t('terminal.xterm.searchInputAria')}
              placeholder={t('terminal.xterm.searchPlaceholder')}
              value={query}
              className="h-7 w-24 min-w-12 flex-1 rounded-md bg-muted px-2 text-xs outline-none focus-visible:ring-1 focus-visible:ring-primary"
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
              <span role="status" className="px-1 text-[11px] text-muted-foreground">
                {searchMessage}
              </span>
            ) : null}
            <Button
              size="icon-sm"
              variant={caseSensitive ? 'secondary' : 'ghost'}
              aria-label={t('terminal.xterm.caseSensitive')}
              title={t('terminal.xterm.caseSensitive')}
              aria-pressed={caseSensitive}
              onClick={() => {
                setCaseSensitive(!caseSensitive);
                find(query, 'next', !caseSensitive, regex, true);
              }}
            >
              Aa
            </Button>
            <Button
              size="icon-sm"
              variant={regex ? 'secondary' : 'ghost'}
              aria-label={t('terminal.xterm.regex')}
              title={t('terminal.xterm.regex')}
              aria-pressed={regex}
              onClick={() => {
                setRegex(!regex);
                find(query, 'next', caseSensitive, !regex, true);
              }}
            >
              .*
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={t('terminal.xterm.prevMatch')}
              title={t('terminal.xterm.prevMatch')}
              onClick={() => find(query, 'prev')}
            >
              <ChevronUp />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={t('terminal.xterm.nextMatch')}
              title={t('terminal.xterm.nextMatch')}
              onClick={() => find(query, 'next')}
            >
              <ChevronDown />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={t('terminal.xterm.closeSearch')}
              title={t('terminal.xterm.closeSearch')}
              onClick={closeSearch}
            >
              <X />
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
