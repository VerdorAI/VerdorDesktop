import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import type { BackgroundTaskSummary__Output } from '@shared/types/index';
import { presentError } from '@/lib/presentError';
import { Button } from '@/components/ui/button';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useConnectionStore } from '@/stores/connection.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { useKeepAliveXterm } from './useKeepAliveXterm';
import { ViewportClaimBar } from './ViewportClaimBar';
import { VERDOR_XTERM_THEMES } from './xtermThemes';

export interface XtermViewportHandle {
  clear: () => void;
  readTailLines: (maxLines?: number) => { totalLines: number; text: string };
}

export interface XtermViewportProps {
  task: BackgroundTaskSummary__Output;
  visible: boolean;
  canAttach: boolean;
  onMountHandle?: (taskId: string, handle: XtermViewportHandle | null) => void;
}

/** 一个任务对应一个常驻 DOM 槽位。隐藏时保留 scrollback、查找条件与流订阅。 */
export function XtermViewport({ task, visible, canAttach, onMountHandle }: XtermViewportProps) {
  const { t } = useAppTranslation('rightSide');
  const { taskId } = task;
  const owner = useTerminalStore((state) => state.viewportOwners[taskId] ?? task.viewportOwnerClientId);
  const unlocked = useTerminalStore((state) => Boolean(state.unlockedAgentTaskIds[taskId]));
  const paused = useTerminalStore((state) => Boolean(state.scrollPausedTaskIds[taskId]));
  const searchOpen = useTerminalStore((state) => Boolean(state.searchOpenByTaskId[taskId]));
  const clientId = useConnectionStore((state) => state.connection.clientId);
  const theme = useUiStore((state) => state.resolvedTheme);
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

  const ownsViewport = Boolean(clientId && owner === clientId);
  const agent = task.scope === 'TASK_SCOPE_SESSION';
  const running = task.status === 'TASK_STATUS_RUNNING';
  const terminal = useKeepAliveXterm({
    taskId,
    visible,
    canAttach,
    ownsViewport,
    paused,
    theme,
    fontFamily: codeFontFamily,
    fontSize: codeFontSize,
    fontRevision: codeFontRevision,
    cols: task.cols,
    rows: task.rows,
    canInput: canAttach && running && ownsViewport && (!agent || unlocked),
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

  const find = (value: string, direction: 'next' | 'prev', matchCase = caseSensitive, useRegex = regex, incremental = false) => {
    if (useRegex && value) {
      try {
        new RegExp(value);
      } catch {
        terminal.clearSearch();
        setSearchMessage(t('terminal.xterm.invalidRegex'));
        return;
      }
    }
    const found = terminal.search(value, direction, { caseSensitive: matchCase, regex: useRegex, incremental });
    setSearchMessage(value && !found ? t('terminal.xterm.noMatches') : '');
  };

  const closeSearch = () => {
    useTerminalStore.getState().setSearchOpen(taskId, false);
    terminal.clearSearch();
    terminal.focus();
  };

  return (
    <div data-terminal-task={taskId} className="relative h-full min-h-0 flex-col"
      style={{ display: visible ? 'flex' : 'none', background: VERDOR_XTERM_THEMES[theme].background }}
      onKeyDown={(event) => {
        if (!searchOpen || event.key !== 'Escape' || event.metaKey || event.ctrlKey || event.altKey) return;
        event.preventDefault();
        event.stopPropagation();
        closeSearch();
      }}>
      {canAttach && running && (
        <ViewportClaimBar taskId={taskId} ownsViewport={ownsViewport} agent={agent} unlocked={unlocked}
          dimensions={terminal.dimensions} />
      )}
      {!running && (
        <p className="shrink-0 border-b border-border bg-muted px-2 py-1 text-xs text-muted-foreground">
          {t('terminal.xterm.exitStatus', {
            status:
              task.status === 'TASK_STATUS_FAILED'
                ? t('terminal.xterm.taskFailed')
                : t('terminal.xterm.processExited'),
            code: task.exitCode,
          })}
        </p>
      )}
      {error && (
        <div role="alert" className="flex items-center gap-2 bg-muted px-2 text-xs text-destructive">
          <span className="min-w-0 flex-1">{presentError(error).message}</span>
          <Button variant="ghost" size="icon-sm" aria-label={t('terminal.xterm.dismissInputError')} onClick={() => setError('')}><X /></Button>
        </div>
      )}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <div ref={terminal.host} className="min-h-0 flex-1 overflow-hidden p-1.5" />
        {searchOpen && (
          <div role="search" aria-label={t('terminal.xterm.searchRegionAria')}
            className="absolute right-1 top-1 z-10 flex max-w-[calc(100%_-_0.5rem)] flex-wrap items-center gap-0.5 rounded-lg border border-border bg-card p-1 text-card-foreground shadow-sm">
            <input ref={searchInput} data-terminal-search aria-label={t('terminal.xterm.searchInputAria')} placeholder={t('terminal.xterm.searchPlaceholder')}
              value={query} className="h-7 w-24 min-w-12 flex-1 rounded-md bg-muted px-2 text-xs outline-none focus-visible:ring-1 focus-visible:ring-primary"
              onChange={(event) => {
                setQuery(event.target.value);
                find(event.target.value, 'next', caseSensitive, regex, true);
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return;
                event.preventDefault();
                find(query, event.shiftKey ? 'prev' : 'next');
              }} />
            {searchMessage && <span role="status" className="px-1 text-[11px] text-muted-foreground">{searchMessage}</span>}
            <Button size="icon-sm" variant={caseSensitive ? 'secondary' : 'ghost'} aria-label={t('terminal.xterm.caseSensitive')} title={t('terminal.xterm.caseSensitive')}
              aria-pressed={caseSensitive} onClick={() => {
                setCaseSensitive(!caseSensitive);
                find(query, 'next', !caseSensitive, regex, true);
              }}>Aa</Button>
            <Button size="icon-sm" variant={regex ? 'secondary' : 'ghost'} aria-label={t('terminal.xterm.regex')} title={t('terminal.xterm.regex')}
              aria-pressed={regex} onClick={() => {
                setRegex(!regex);
                find(query, 'next', caseSensitive, !regex, true);
              }}>.*</Button>
            <Button size="icon-sm" variant="ghost" aria-label={t('terminal.xterm.prevMatch')} title={t('terminal.xterm.prevMatch')} onClick={() => find(query, 'prev')}><ChevronUp /></Button>
            <Button size="icon-sm" variant="ghost" aria-label={t('terminal.xterm.nextMatch')} title={t('terminal.xterm.nextMatch')} onClick={() => find(query, 'next')}><ChevronDown /></Button>
            <Button size="icon-sm" variant="ghost" aria-label={t('terminal.xterm.closeSearch')} title={t('terminal.xterm.closeSearch')} onClick={closeSearch}><X /></Button>
          </div>
        )}
      </div>
    </div>
  );
}
