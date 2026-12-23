import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import {
  ArrowUpRight,
  ChevronsRight,
  Lock,
  MessageSquareQuote,
  Pause,
  Play,
  Plus,
  Search,
  Square,
  SquareTerminal,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { XtermViewport, type XtermViewportHandle } from '@/features/terminal/XtermViewport';
import { useTerminalTasks } from '@/features/terminal/useTerminalTasks';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  isBrowserAsyncRenderRuntime,
  scheduleAfterPaintTransition,
  useSafeDeferredValue,
} from '@/lib/asyncRender';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { SheetContentLoading } from './SheetContentLoading';

export interface RightSideTerminalTabProps {
  paneIdx?: 0 | 1;
  /** 保活宿主可显式传递实际可见性。省略时跟随右侧面板所选标签。 */
  visible?: boolean;
  /** 是否处于大屏基础宽度内嵌直显双栏态。 */
  inlineDetail?: boolean;
}

const compactActionButton =
  'inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-border/80 bg-background/70 px-2 text-[11px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent disabled:cursor-not-allowed disabled:opacity-45';

const expandSheetPill =
  'inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-primary/35 bg-primary/10 px-2 text-[11px] font-medium text-primary tx-fast cursor-pointer hover:bg-primary/15';

/** Right Side 终端页（`sheet-optional`：默认紧凑直览，支持按需展开大屏与 260px 会话列表；全程保活不卸载）。 */
export function RightSideTerminalTab({
  paneIdx = 0,
  visible,
  inlineDetail = false,
}: RightSideTerminalTabProps) {
  const { t } = useAppTranslation(['rightSide', 'common']);
  const { workspaceRoot, canonicalRoot, sessionId } = useTerminalTasks();
  const panelVisible = useUiStore((state) =>
    state.rightOpen && state.panes[paneIdx].activeTab === 'terminal' && (paneIdx === 0 || state.rightSplit));
  const sheetOpen = useUiStore((state) => state.panes[paneIdx].sheetOpen);
  const isOverlaySheet = sheetOpen && !inlineDetail;
  const showSplitLayout = isOverlaySheet || inlineDetail;
  const connected = useConnectionStore((state) => state.connection.status === 'connected');
  const allTasks = useTerminalStore((state) => state.tasks);
  const deferredAllTasks = useSafeDeferredValue(allTasks);
  const activeTaskId = useTerminalStore((state) => state.activeTaskId);
  const userTasks = useMemo(
    () =>
      deferredAllTasks.filter(
        (task) => task.scope === 'TASK_SCOPE_WORKSPACE' && task.workspaceRoot === canonicalRoot,
      ),
    [canonicalRoot, deferredAllTasks],
  );
  const agentTasks = useMemo(
    () =>
      deferredAllTasks.filter(
        (task) => sessionId && task.scope === 'TASK_SCOPE_SESSION' && task.sessionId === sessionId,
      ),
    [deferredAllTasks, sessionId],
  );
  const tasks = useMemo(() => [...userTasks, ...agentTasks], [agentTasks, userTasks]);
  const groups = useMemo(
    () =>
      [
        [t('terminal.tab.userTerminals'), userTasks],
        [t('terminal.tab.agentBackground'), agentTasks],
      ] as const,
    [agentTasks, t, userTasks],
  );
  const selected = tasks.find((task) => task.taskId === activeTaskId) ?? tasks[0];
  const selectedId = selected?.taskId;
  const running = selected?.status === 'TASK_STATUS_RUNNING';
  const paused = useTerminalStore((state) => Boolean(selectedId && state.scrollPausedTaskIds[selectedId]));
  const searchOpen = useTerminalStore((state) => Boolean(selectedId && state.searchOpenByTaskId[selectedId]));
  const canAttachPty = getPlatformCapabilities().canAttachPty;
  const canAttach = connected && canAttachPty;
  const shown = panelVisible && visible !== false;
  const browserRuntime = isBrowserAsyncRenderRuntime();
  // 按需懒保活终端视口：浏览器端仅在某任务实际被激活查看时才经 rAF 异步创建 Xterm 实例，
  // 创建后永久保活至任务移除，彻底杜绝多后台任务在首帧同步批量 `new Terminal()` 引发卡顿。
  const [mountedTaskIds, setMountedTaskIds] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    if (!browserRuntime) return;
    const liveIds = new Set(tasks.map((t) => t.taskId));
    setMountedTaskIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (liveIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [browserRuntime, tasks]);
  useEffect(() => {
    if (!browserRuntime || !shown || !selectedId) return;
    if (mountedTaskIds.has(selectedId)) return;
    return scheduleAfterPaintTransition(() => {
      setMountedTaskIds((prev) => {
        if (prev.has(selectedId)) return prev;
        const next = new Set(prev);
        next.add(selectedId);
        return next;
      });
    }, 1);
  }, [browserRuntime, mountedTaskIds, selectedId, shown]);
  const renderedViewportTasks = useMemo(
    () => (browserRuntime ? tasks.filter((task) => mountedTaskIds.has(task.taskId)) : tasks),
    [browserRuntime, mountedTaskIds, tasks],
  );
  const waitingSelectedViewport = Boolean(
    browserRuntime && shown && selectedId && !mountedTaskIds.has(selectedId),
  );
  const [creating, setCreating] = useState(false);
  const [forceAvailable, setForceAvailable] = useState<ReadonlySet<string>>(() => new Set());
  const stopTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const viewportHandles = useRef(new Map<string, XtermViewportHandle>());
  const [error, setError] = useState('');

  const handleMountViewport = useCallback((taskId: string, handle: XtermViewportHandle | null) => {
    if (handle) viewportHandles.current.set(taskId, handle);
    else viewportHandles.current.delete(taskId);
  }, []);

  useEffect(() => {
    if (!connected || !workspaceRoot) return;
    const workspace = useWorkspaceStore.getState();
    workspace.setExpandedDirs(workspaceRoot, workspace.expandedDirs[workspaceRoot] ?? []);
  }, [connected, workspaceRoot]);

  useEffect(() => {
    const timers = stopTimers.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const create = async () => {
    setCreating(true);
    setError('');
    try {
      const created = await useTerminalStore.getState().createUserTerminal({ workspaceRoot, cols: 80, rows: 24 });
      if (useUiStore.getState().panes[paneIdx].sheetOpen) {
        useUiStore.getState().selectItemForSheet(paneIdx, created.taskId);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('terminal.tab.createFailed'));
    } finally {
      setCreating(false);
    }
  };

  const stop = async (taskId: string, force: boolean) => {
    setError('');
    if (!force && !stopTimers.current.has(taskId) && !forceAvailable.has(taskId)) {
      stopTimers.current.set(taskId, setTimeout(() => {
        stopTimers.current.delete(taskId);
        const task = useTerminalStore.getState().tasks.find((item) => item.taskId === taskId);
        if (task?.status === 'TASK_STATUS_RUNNING') setForceAvailable((previous) => new Set([...previous, taskId]));
      }, 3000));
    }
    try {
      const result = await useTerminalStore.getState().killTask(taskId, force);
      if (!result.ok) setError(result.message || t('terminal.tab.stopFailed'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('terminal.tab.stopFailed'));
    }
  };

  const expandSheet = () => {
    useUiStore.getState().selectItemForSheet(paneIdx, selectedId ?? 'terminal');
  };

  const collapseSheet = () => {
    useUiStore.getState().collapsePaneSheet(paneIdx);
  };

  const selectSessionInList = (taskId: string) => {
    startTransition(() => {
      useTerminalStore.getState().setActiveTask(taskId);
      useUiStore.getState().selectItemForSheet(paneIdx, taskId);
    });
  };

  const clearSelectedViewport = () => {
    if (!selectedId) return;
    viewportHandles.current.get(selectedId)?.clear();
  };

  const quoteSelectedOutput = () => {
    if (!selected) return;
    const sample = viewportHandles.current.get(selected.taskId)?.readTailLines(40);
    if (!sample?.text) {
      useUiStore.getState().pushToast(t('terminal.tab.noOutputToQuote'), 'info');
      return;
    }
    const lineCount = sample.text.split('\n').length;
    const endLine = Math.max(1, sample.totalLines);
    const startLine = Math.max(1, endLine - lineCount + 1);
    const title = selected.title || selected.command || t('terminal.tab.defaultTitle');
    useWorkspaceStore.getState().enqueueComposerQuote({
      filePath: `terminal://${selected.taskId}`,
      startLine,
      endLine,
      snippet: sample.text,
      label: t('terminal.tab.quoteLabel', { title }),
      kind: 'code',
    });
    useUiStore.getState().pushToast(t('terminal.tab.quotedToast'), 'info');
  };

  const renderPlaybackControls = (compactForceHeight: boolean) => (
    <>
      <Button variant="ghost" size="icon-sm" aria-label={t('terminal.tab.find')} title={t('terminal.tab.findShortcut')} aria-pressed={searchOpen} disabled={!selectedId}
        onClick={() => selectedId && useTerminalStore.getState().setSearchOpen(selectedId, !searchOpen)}><Search /></Button>
      <Button variant="ghost" size="icon-sm" aria-label={paused ? t('terminal.tab.resumeFollow') : t('terminal.tab.pauseScroll')}
        title={paused ? t('terminal.tab.resumeFollow') : t('terminal.tab.pauseScroll')} aria-pressed={paused} disabled={!selectedId}
        onClick={() => selectedId && useTerminalStore.getState().toggleScrollPaused(selectedId)}>
        {paused ? <Play /> : <Pause />}
      </Button>
      <Button variant="ghost" size="icon-sm" aria-label={t('terminal.tab.stopProcess')} title={t('terminal.tab.stopProcess')}
        disabled={!canAttach || !running} onClick={() => selectedId && void stop(selectedId, false)}><Square /></Button>
      {running && selectedId && forceAvailable.has(selectedId) && (
        <Button
          variant="outline"
          size="sm"
          className={compactForceHeight ? 'h-7 px-2 text-xs text-destructive' : 'h-6 px-2 text-[11px] text-destructive'}
          disabled={!canAttach}
          onClick={() => void stop(selectedId, true)}
        >
          {t('terminal.tab.forceKill')}
        </Button>
      )}
    </>
  );

  return (
    <section
      aria-label={t('terminal.tab.defaultTitle')}
      data-slot={showSplitLayout ? 'right-terminal-sheet-wrap' : 'right-terminal-compact'}
      data-sheet-open={isOverlaySheet ? 'true' : 'false'}
      data-inline-detail={inlineDetail ? 'true' : 'false'}
      className={cn(
        'h-full min-h-0 min-w-0 flex-1 overflow-hidden select-none',
        showSplitLayout ? 'flex-row' : 'flex-col',
      )}
      style={{ display: shown ? 'flex' : 'none' }}
    >
      {/* 左侧主终端视口：通过固定节点层级实现「紧凑态 ↔ 宽屏双栏/覆盖大屏」切换零卸载保活 */}
      <div
        data-slot={showSplitLayout ? 'right-terminal-sheet' : 'right-terminal-main'}
        className="@container flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
      >
        {showSplitLayout ? (
          <header
            data-slot="right-terminal-sheet-toolbar"
            className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border bg-card px-2.5"
          >
            <div className="flex min-w-0 items-center gap-2">
              <span
                aria-hidden="true"
                className={cn(
                  'size-2 shrink-0 rounded-full',
                  running ? 'bg-primary' : 'bg-muted-foreground/45',
                )}
              />
              <span className="truncate text-[12px] font-semibold text-foreground">
                {selected?.title || selected?.command || t('terminal.tab.defaultTitle')}
              </span>
              {selected?.command && selected.command !== selected.title ? (
                <span className="hidden truncate font-mono text-[11px] text-muted-foreground @[520px]:inline">
                  {selected.command}
                </span>
              ) : null}
              {selected ? (
                <StatusMicroBadge tone={running ? 'primary' : 'muted'}>
                  {running ? t('terminal.tab.running') : t('terminal.tab.exited', { code: selected.exitCode })}
                </StatusMicroBadge>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                data-slot="right-terminal-clear"
                disabled={!selectedId}
                onClick={clearSelectedViewport}
                className={compactActionButton}
              >
                {t('terminal.tab.clearScreen')}
              </button>
              <button
                type="button"
                data-slot="right-terminal-quote"
                disabled={!selectedId}
                title={t('terminal.tab.quoteLogTitle')}
                onClick={quoteSelectedOutput}
                className={compactActionButton}
              >
                <MessageSquareQuote className="size-3" strokeWidth={1.75} aria-hidden="true" />
                <span>{t('terminal.tab.quoteLog')}</span>
              </button>
              {renderPlaybackControls(false)}
              {isOverlaySheet ? (
                <button
                  type="button"
                  data-slot="right-terminal-collapse-sheet"
                  title={t('terminal.tab.collapseToCompactTitle')}
                  onClick={collapseSheet}
                  className={compactActionButton}
                >
                  <ChevronsRight className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                  <span>{t('terminal.tab.collapseToCompact')}</span>
                </button>
              ) : null}
            </div>
          </header>
        ) : (
          <header className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border px-2 py-1.5">
            <div className="relative flex h-7 min-w-28 flex-1 items-center gap-1.5 rounded-md border border-border bg-background/80 px-2">
              <span
                aria-hidden="true"
                className={
                  running
                    ? 'size-1.5 shrink-0 rounded-full bg-primary'
                    : 'size-1.5 shrink-0 rounded-full bg-muted-foreground/45'
                }
              />
              <select aria-label={t('terminal.tab.selectTerminal')} value={selectedId ?? ''} disabled={!tasks.length}
                className="h-full min-w-0 flex-1 truncate bg-transparent font-mono text-[11.5px] text-foreground outline-none"
                onChange={(event) => useTerminalStore.getState().setActiveTask(event.target.value)}>
                {!tasks.length && <option value="">{t('terminal.tab.selectTerminal')}</option>}
                {groups.map(([label, entries]) => entries.length > 0 && (
                    <optgroup key={label} label={label}>
                      {entries.map((task) => (
                        <option key={task.taskId} value={task.taskId}>
                          {task.title || task.command || 'Shell'}
                          {task.status !== 'TASK_STATUS_RUNNING'
                            ? t('terminal.tab.exitCodeOption', { code: task.exitCode })
                            : ''}
                        </option>
                      ))}
                    </optgroup>
                ))}
              </select>
              {selected ? (
                <StatusMicroBadge tone={running ? 'primary' : 'muted'}>
                  {running ? t('terminal.tab.running') : t('terminal.tab.exited', { code: selected.exitCode })}
                </StatusMicroBadge>
              ) : null}
            </div>
            <Button variant="ghost" size="icon-sm" aria-label={t('terminal.tab.newUserTerminal')} title={t('terminal.tab.newUserTerminal')}
              disabled={!canAttach || !workspaceRoot || creating} onClick={() => void create()}><Plus /></Button>
            {renderPlaybackControls(true)}
            <button
              type="button"
              data-slot="right-terminal-expand-sheet"
              title={t('terminal.tab.expandSheetTitle')}
              onClick={expandSheet}
              className={expandSheetPill}
            >
              <ArrowUpRight className="size-3" strokeWidth={1.9} aria-hidden="true" />
              <span>{t('terminal.tab.expandSheet')}</span>
            </button>
          </header>
        )}

        {!canAttachPty && <p className="border-b border-border bg-muted/45 px-2.5 py-1.5 text-[11.5px] text-muted-foreground">{t('terminal.tab.webNoInteractive')}</p>}
        {canAttachPty && !connected && <p className="border-b border-border bg-muted/45 px-2.5 py-1.5 text-[11.5px] text-muted-foreground">{t('terminal.tab.connectRequired')}</p>}
        {error && <p role="alert" className="border-b border-border bg-destructive/10 px-2.5 py-1.5 text-[11.5px] text-destructive"><ErrorMessage error={error} action={t('terminal.tab.operationFailed')} /></p>}

        <div className="relative min-h-0 flex-1 select-text">
          {!tasks.length && (
            <div className="flex h-full flex-col items-center justify-center gap-2.5 px-4 text-center text-xs text-muted-foreground select-none">
              <span className="flex size-9 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                <SquareTerminal className="size-4" aria-hidden="true" />
              </span>
              <p>{workspaceRoot ? t('terminal.tab.emptyWithRoot') : t('terminal.tab.emptyNoRoot')}</p>
            </div>
          )}
          {waitingSelectedViewport && (
            <div className="absolute inset-0 z-[1] bg-background">
              <SheetContentLoading variant="code" label={t('terminal.tab.preparingViewport')} />
            </div>
          )}
          {renderedViewportTasks.map((task) => (
            <XtermViewport
              key={task.taskId}
              task={task}
              canAttach={canAttach}
              visible={shown && task.taskId === selectedId}
              onMountHandle={handleMountViewport}
            />
          ))}
        </div>

        {!showSplitLayout && tasks.length > 0 && (
          <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-border/70 bg-muted/30 px-2.5 py-1 text-[10.5px] text-muted-foreground">
            <span className="truncate font-mono tabular">
              {t('terminal.tab.footerSummary', {
                scope:
                  selected?.scope === 'TASK_SCOPE_SESSION'
                    ? t('terminal.tab.agentBackground')
                    : t('terminal.tab.userTerminals'),
                count: tasks.filter((item) => item.status === 'TASK_STATUS_RUNNING').length,
              })}
            </span>
            <span className="shrink-0">{t('terminal.tab.footerKeepAlive')}</span>
          </footer>
        )}
      </div>

      {/* 右侧 260px 锚定终端会话列表（大屏覆盖展开或宽屏内嵌直显态展示，移动端全屏由 RightSideCard 隐藏） */}
      {showSplitLayout ? (
        <aside
          data-slot="right-terminal-list"
          aria-label={t('terminal.tab.sessionListAria')}
          className="flex w-[260px] shrink-0 flex-col border-l border-border bg-card"
        >
          <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border/70 px-3">
            <div className="flex min-w-0 items-center gap-1.5">
              <SquareTerminal className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
              <span className="truncate text-[12px] font-medium text-foreground">
                {t('terminal.tab.sessionListTitle')}
              </span>
              <StatusMicroBadge tone="muted" className="tabular-nums">{tasks.length}</StatusMicroBadge>
            </div>
            <button
              type="button"
              data-slot="right-terminal-new-btn"
              disabled={!canAttach || !workspaceRoot || creating}
              onClick={() => void create()}
              className={compactActionButton}
            >
              <Plus className="size-3" strokeWidth={1.9} aria-hidden="true" />
              <span>{t('common:actions.create')}</span>
            </button>
          </div>

          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-2">
            {!tasks.length ? (
              <div className="flex flex-col items-center gap-2.5 rounded-lg border border-dashed border-border/80 bg-background/40 px-4 py-6 text-center">
                <span className="flex size-9 items-center justify-center rounded-md bg-accent/60 text-muted-foreground">
                  <SquareTerminal className="size-4" strokeWidth={1.75} aria-hidden="true" />
                </span>
                <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                  {workspaceRoot ? t('terminal.tab.emptyWithRoot') : t('terminal.tab.emptyListNoRoot')}
                </p>
              </div>
            ) : groups.map(([groupLabel, entries]) => entries.length > 0 && (
              <div key={groupLabel} className="space-y-1">
                <div className="px-1.5 text-[10.5px] font-medium text-muted-foreground">
                  {groupLabel} ({entries.length})
                </div>
                <div className="space-y-1" role="list">
                  {entries.map((task) => {
                    const isSelected = task.taskId === selectedId;
                    const isRun = task.status === 'TASK_STATUS_RUNNING';
                    const isReadOnlyAgent = task.scope === 'TASK_SCOPE_SESSION';
                    return (
                      <div
                        key={task.taskId}
                        role="listitem"
                        data-slot="right-terminal-session-item"
                        data-task-id={task.taskId}
                        data-active={isSelected ? 'true' : 'false'}
                        tabIndex={0}
                        onClick={() => selectSessionInList(task.taskId)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            selectSessionInList(task.taskId);
                          }
                        }}
                        className={cn(
                          'group flex items-center gap-2 rounded-md border px-2.5 py-2 text-left tx-fast cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          isSelected
                            ? 'border-primary/40 bg-primary/8 text-foreground'
                            : 'border-transparent bg-background/50 text-foreground hover:border-border/70 hover:bg-accent/45',
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            'size-1.5 shrink-0 rounded-full',
                            isRun ? 'bg-primary' : 'bg-muted-foreground/45',
                          )}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[12px] font-medium leading-tight">
                              {task.title || task.command || 'Shell'}
                            </span>
                            <StatusMicroBadge tone={isRun ? 'primary' : 'muted'}>
                              {isRun
                                ? t('terminal.tab.running')
                                : t('terminal.tab.exited', { code: task.exitCode })}
                            </StatusMicroBadge>
                          </div>
                          {task.command ? (
                            <div className="mt-0.5 truncate font-mono text-[10.5px] text-muted-foreground">
                              {task.command}
                            </div>
                          ) : null}
                        </div>
                        {isReadOnlyAgent ? (
                          <Lock className="size-3 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-label={t('terminal.tab.readOnlyFollowAria')} />
                        ) : null}
                        {isRun ? (
                          <button
                            type="button"
                            disabled={!canAttach}
                            aria-label={t('terminal.tab.stopTask', {
                              title: task.title || task.command || t('terminal.tab.defaultTitle'),
                            })}
                            title={t('terminal.tab.stopTask', {
                              title: task.title || task.command || t('terminal.tab.defaultTitle'),
                            })}
                            onClick={(event) => {
                              event.stopPropagation();
                              void stop(task.taskId, false);
                            }}
                            className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-background/80 hover:text-destructive disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <Square className="size-3" strokeWidth={1.8} aria-hidden="true" />
                          </button>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          <div className="shrink-0 border-t border-border/70 px-3 py-1.5 text-[10.5px] text-muted-foreground">
            {isOverlaySheet ? t('terminal.tab.sheetFooterOverlay') : t('terminal.tab.sheetFooterInline')}
          </div>
        </aside>
      ) : null}
    </section>
  );
}
