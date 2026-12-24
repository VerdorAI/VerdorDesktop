import { useEffect, useLayoutEffect, useRef } from 'react';
import { Terminal, type IMarker, type ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon, type ISearchOptions } from '@xterm/addon-search';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import '@xterm/xterm/css/xterm.css';
import {
  inferTaskLogFormat,
  isTaskStatusTerminal,
  resolveTaskCapabilities,
  type BackgroundTaskSummary__Output,
  type TaskLogFormat__Output,
  type TaskStatus__Output,
} from '@shared/types/index';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { useConnectionStore } from '@/stores/connection.store';
import { useTerminalStore, type TerminalStoreState } from '@/stores/terminal.store';
import { VERDOR_XTERM_SEARCH, VERDOR_XTERM_THEMES, type XtermTone } from './xtermThemes';
import { DEFAULT_COLOR_PALETTE, type ColorPalette } from '@shared/types/preferences';
import {
  acquireTerminalWebgl,
  clearActiveTerminalWebglAtlas,
  loadTerminalWebgl,
  openTerminalLink,
  safeFit,
} from './xtermViewportActions';

// ==============================
// 导出 Hook 选项与私有常量
// ==============================

const DEFAULT_XTERM_FONT_FAMILY =
  '"Verdor JetBrains Mono", "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

const INTERACTIVE_SCROLLBACK = 5000;
const READONLY_SCROLLBACK = 20000;
const LARGE_LOG_TAIL_BYTES = 256 * 1024;
const LARGE_LOG_TAIL_BIGINT = 262144n;
const MAX_LIVE_REPLAY_BYTES = 512 * 1024;
const MAX_LIVE_REPLAY_CHUNKS = 512;

export interface KeepAliveOptions {
  taskId: string;
  visible: boolean;
  canAttach: boolean;
  /** 综合能力、归属、解锁与运行态后的实时键盘可写状态。 */
  canInput: boolean;
  /** 任务能力是否允许写入标准输入（所有只读、外部与历史任务恒为 `false`）。 */
  canWriteInput?: boolean;
  /** 任务能力是否允许向后端同步终端尺寸。 */
  canResizeViewport?: boolean;
  /** 是否属于强只读任务（`!canWriteInput && !canResizeViewport`）。 */
  isReadOnly?: boolean;
  /** 任务当前状态（用于读写分流与终态守卫）。 */
  taskStatus?: TaskStatus__Output;
  /** 任务日志格式（仅 `ANSI_STREAM` 走终端流或历史日志分片）。 */
  taskLogFormat?: TaskLogFormat__Output;
  /** 任务已知持久化日志总字节数（超过 256 KiB 时先拉尾部再续流）。 */
  logSizeBytes?: string;
  ownsViewport: boolean;
  paused: boolean;
  theme: 'dark' | 'light';
  /** 当前配色（缺省为 `moon` 月下竹影）。 */
  palette?: ColorPalette;
  fontFamily?: string;
  fontSize?: number;
  fontRevision?: number;
  cols: number;
  rows: number;
  onInputError: (error: string) => void;
}

interface TerminalInstance {
  term: Terminal;
  fit: FitAddon;
  search: SearchAddon;
  clearSearch: () => void;
}

interface LiveChunkRecord {
  offset: bigint;
  data: Uint8Array;
}

const watchUsers = new Map<string, number>();

function parseBigIntSafe(value: string | number | undefined | null): bigint {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return BigInt(Math.trunc(value));
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d+$/.test(trimmed)) {
      return BigInt(trimmed);
    }
  }
  return 0n;
}

function findTaskInStore(
  state: Pick<TerminalStoreState, 'tasks' | 'sessionTasksBySessionId'>,
  taskId: string,
): BackgroundTaskSummary__Output | undefined {
  let found = state.tasks.find((item) => item.taskId === taskId);
  for (const bucket of Object.values(state.sessionTasksBySessionId)) {
    const candidate = bucket.find((item) => item.taskId === taskId);
    if (!candidate) continue;
    if (
      !found ||
      parseBigIntSafe(candidate.updatedUnixMs) >= parseBigIntSafe(found.updatedUnixMs)
    ) {
      found = candidate;
    }
  }
  return found;
}

function resolveXtermTheme(palette: ColorPalette, theme: XtermTone, canInput: boolean): ITheme {
  const base = VERDOR_XTERM_THEMES[palette][theme];
  if (canInput) return base;
  return {
    ...base,
    cursor: 'transparent',
    cursorAccent: 'transparent',
  };
}

// ==============================
// 导出保活终端实例管理 Hook
// ==============================

/**
 * 槽位在挂载期间持有终端实例与输出流，实施强只读防线、读写分流与历史分片正序重放。
 */
export function useKeepAliveXterm(options: KeepAliveOptions) {
  const { taskId, visible, canAttach, canInput, ownsViewport, paused, theme } = options;
  const palette = options.palette ?? DEFAULT_COLOR_PALETTE;
  const effectiveCanWriteInput = options.canWriteInput ?? canInput;
  const effectiveCanResizeViewport = options.canResizeViewport ?? ownsViewport;
  const effectiveIsReadOnly =
    options.isReadOnly ?? (!effectiveCanWriteInput && !effectiveCanResizeViewport);
  const storeTaskSnapshot = findTaskInStore(useTerminalStore.getState(), taskId);
  const effectiveTaskStatus: TaskStatus__Output =
    options.taskStatus ?? storeTaskSnapshot?.status ?? 'TASK_STATUS_RUNNING';
  const effectiveLogFormat: TaskLogFormat__Output =
    options.taskLogFormat ??
    (storeTaskSnapshot ? inferTaskLogFormat(storeTaskSnapshot) : 'TASK_LOG_FORMAT_ANSI_STREAM');
  const effectiveFontFamily = options.fontFamily || DEFAULT_XTERM_FONT_FAMILY;
  const effectiveFontSize = options.fontSize || 12;
  const effectiveFontRevision = options.fontRevision ?? 0;

  const historyState = useTerminalStore((state) => state.historyByTaskId[taskId]);
  const historyVersion = historyState?.version ?? 0;

  const host = useRef<HTMLDivElement>(null);
  const instance = useRef<TerminalInstance>(null);
  const current = useRef({
    ...options,
    canWriteInput: effectiveCanWriteInput,
    canResizeViewport: effectiveCanResizeViewport,
    isReadOnly: effectiveIsReadOnly,
    taskStatus: effectiveTaskStatus,
    taskLogFormat: effectiveLogFormat,
  });
  const fontDirtyRef = useRef(false);
  const lastFontRef = useRef({
    fontFamily: effectiveFontFamily,
    fontSize: effectiveFontSize,
    fontRevision: effectiveFontRevision,
  });
  const measureTriggerRef = useRef<(() => void) | null>(null);
  const liveChunksRef = useRef<LiveChunkRecord[]>([]);
  const liveBytesRef = useRef(0);
  const hasOutputRef = useRef(false);
  const lastAppliedHistoryVersionRef = useRef(0);
  const appliedHistoryLatestOffsetRef = useRef<bigint>(0n);

  useLayoutEffect(() => {
    current.current = {
      ...options,
      canWriteInput: effectiveCanWriteInput,
      canResizeViewport: effectiveCanResizeViewport,
      isReadOnly: effectiveIsReadOnly,
      taskStatus: effectiveTaskStatus,
      taskLogFormat: effectiveLogFormat,
    };
  });

  useLayoutEffect(() => {
    if (!host.current) return;
    const initial = current.current;
    const initialFontFamily = initial.fontFamily || DEFAULT_XTERM_FONT_FAMILY;
    const initialFontSize = initial.fontSize || 12;
    const initialFontRevision = initial.fontRevision ?? 0;
    lastFontRef.current = {
      fontFamily: initialFontFamily,
      fontSize: initialFontSize,
      fontRevision: initialFontRevision,
    };
    fontDirtyRef.current = false;
    liveChunksRef.current = [];
    liveBytesRef.current = 0;
    hasOutputRef.current = false;
    lastAppliedHistoryVersionRef.current = 0;
    appliedHistoryLatestOffsetRef.current = 0n;

    const term = new Terminal({
      cols: initial.cols || 80,
      rows: initial.rows || 24,
      scrollback: initial.isReadOnly ? READONLY_SCROLLBACK : INTERACTIVE_SCROLLBACK,
      fontFamily: initialFontFamily,
      fontSize: initialFontSize,
      lineHeight: 1.15,
      allowProposedApi: true,
      cursorBlink: initial.canInput,
      disableStdin: !initial.canInput,
      scrollOnUserInput: !initial.paused,
      theme: resolveXtermTheme(initial.palette ?? DEFAULT_COLOR_PALETTE, initial.theme, initial.canInput),
    });
    const fit = new FitAddon();
    const search = new SearchAddon();
    term.loadAddon(fit);
    term.loadAddon(search);
    term.loadAddon(
      new WebLinksAddon((event, url) => {
        event.preventDefault();
        openTerminalLink(taskId, url);
      }),
    );
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = '11';
    term.open(host.current);
    instance.current = {
      term,
      fit,
      search,
      clearSearch: () => {
        search.clearDecorations();
        term.clearSelection();
      },
    };

    term.attachCustomKeyEventHandler((event) => {
      if (
        event.key === 'Escape' &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        useTerminalStore.getState().searchOpenByTaskId[taskId]
      ) {
        if (event.type === 'keydown') {
          event.preventDefault();
          event.stopPropagation();
          useTerminalStore.getState().setSearchOpen(taskId, false);
          instance.current?.clearSearch();
        }
        return false;
      }
      if (!event.metaKey || event.ctrlKey || event.altKey) return true;
      const key = event.key.toLowerCase();
      if (key === 'f') {
        if (event.type === 'keydown') {
          event.preventDefault();
          event.stopPropagation();
          useTerminalStore.getState().setSearchOpen(taskId, true);
          host.current?.parentElement?.querySelector<HTMLInputElement>('[data-terminal-search]')?.focus();
        }
        return false;
      }
      return !['.', 'k', '\\'].includes(key);
    });

    let disposed = false;
    let anchor: IMarker | undefined;
    let writing = 0;

    const unsubscribe = useTerminalStore.getState().subscribeTaskOutput(taskId, (data, offset) => {
      const endOffset = parseBigIntSafe(offset);
      if (appliedHistoryLatestOffsetRef.current > 0n && endOffset > 0n && endOffset <= appliedHistoryLatestOffsetRef.current) {
        return;
      }
      hasOutputRef.current = true;
      const copied = Uint8Array.from(data);
      liveChunksRef.current.push({ offset: endOffset, data: copied });
      liveBytesRef.current += copied.byteLength;
      while (
        liveBytesRef.current > MAX_LIVE_REPLAY_BYTES ||
        liveChunksRef.current.length > MAX_LIVE_REPLAY_CHUNKS
      ) {
        const dropped = liveChunksRef.current.shift();
        if (dropped) liveBytesRef.current -= dropped.data.byteLength;
      }

      const buffer = term.buffer.active;
      if (current.current.paused && buffer.type === 'normal' && !anchor) {
        anchor = term.registerMarker(buffer.viewportY - buffer.baseY - buffer.cursorY);
      }
      writing++;
      term.write(data, () => {
        if (disposed) return;
        if (anchor && current.current.paused && term.buffer.active.type === 'normal') {
          term.scrollToLine(Math.max(0, anchor.line));
        }
        if (--writing === 0) {
          anchor?.dispose();
          anchor = undefined;
        }
      });
    });

    // 强只读任务绝不注册 onData 写入回调；交互式 PTY 也保留运行时能力与所有权多重守卫
    const input =
      initial.isReadOnly || !initial.canWriteInput
        ? null
        : term.onData((data) => {
            if (
              current.current.isReadOnly ||
              !current.current.canWriteInput ||
              !current.current.canInput
            ) {
              return;
            }
            const state = useTerminalStore.getState();
            const clientId = useConnectionStore.getState().connection.clientId;
            const task = findTaskInStore(state, taskId);
            const owner = state.viewportOwners[taskId] ?? task?.viewportOwnerClientId;
            if (
              !task ||
              !clientId ||
              owner !== clientId ||
              task.status !== 'TASK_STATUS_RUNNING' ||
              !resolveTaskCapabilities(task).canWriteInput ||
              (task.scope === 'TASK_SCOPE_SESSION' && !state.unlockedAgentTaskIds[taskId])
            ) {
              return;
            }
            void state
              .writeInput(taskId, data)
              .then((response) => {
                if (!response.ok && !disposed) {
                  current.current.onInputError(
                    response.message ||
                      rendererI18n.t('rightSide:terminal.xterm.inputRejected', {
                        lng: getActiveRendererLocale(),
                      }),
                  );
                }
              })
              .catch((error: unknown) => {
                if (!disposed) {
                  current.current.onInputError(
                    error instanceof Error
                      ? error.message
                      : rendererI18n.t('rightSide:terminal.xterm.writeFailed', {
                          lng: getActiveRendererLocale(),
                        }),
                  );
                }
              });
          });

    return () => {
      disposed = true;
      anchor?.dispose();
      unsubscribe();
      input?.dispose();
      term.dispose();
      instance.current = null;
    };
  }, [taskId]);

  // 读写分流：活跃 ANSI_STREAM 才走 WatchBackground（大日志先拉 256 KiB 尾部续流），终态仅拉只读历史分片
  useEffect(() => {
    if (!canAttach || effectiveLogFormat !== 'TASK_LOG_FORMAT_ANSI_STREAM') return;
    const store = useTerminalStore.getState();

    if (isTaskStatusTerminal(effectiveTaskStatus)) {
      void store.loadTaskHistory(taskId, { tailBytes: LARGE_LOG_TAIL_BYTES });
      return;
    }

    if (effectiveTaskStatus !== 'TASK_STATUS_RUNNING') {
      return;
    }

    let cancelled = false;
    let acquiredWatch = false;

    const startLiveWatch = () => {
      if (cancelled) return;
      const latestTask = findTaskInStore(useTerminalStore.getState(), taskId);
      if (latestTask && isTaskStatusTerminal(latestTask.status)) return;
      acquiredWatch = true;
      watchUsers.set(taskId, (watchUsers.get(taskId) ?? 0) + 1);
      void useTerminalStore.getState().ensureWatchTask(taskId);
    };

    const sizeBytes = parseBigIntSafe(current.current.logSizeBytes);
    const existingHistory = store.historyByTaskId[taskId];
    if (sizeBytes > LARGE_LOG_TAIL_BIGINT && !existingHistory?.loaded) {
      void store
        .loadTaskHistory(taskId, { tailBytes: LARGE_LOG_TAIL_BYTES })
        .then(() => {
          startLiveWatch();
        })
        .catch(() => {
          startLiveWatch();
        });
    } else {
      startLiveWatch();
    }

    return () => {
      cancelled = true;
      if (!acquiredWatch) return;
      const users = (watchUsers.get(taskId) ?? 1) - 1;
      if (users > 0) {
        watchUsers.set(taskId, users);
      } else {
        watchUsers.delete(taskId);
        void useTerminalStore.getState().releaseWatchTask(taskId);
      }
    };
  }, [taskId, canAttach, effectiveTaskStatus, effectiveLogFormat]);

  // 有序历史分片 term.reset() + 正序重放（向上补拉后按相对底部偏移恢复阅读锚点）
  useLayoutEffect(() => {
    const terminal = instance.current;
    if (!terminal || !historyState || historyVersion === 0) return;
    if (historyVersion === lastAppliedHistoryVersionRef.current) return;
    if (historyState.chunks.length === 0) {
      lastAppliedHistoryVersionRef.current = historyVersion;
      return;
    }

    const { term } = terminal;
    const linesFromBottom = Math.max(0, term.buffer.active.baseY - term.buffer.active.viewportY);
    const latestHistoryOffset = parseBigIntSafe(historyState.latestLoadedOffset);
    lastAppliedHistoryVersionRef.current = historyVersion;
    appliedHistoryLatestOffsetRef.current = latestHistoryOffset;
    hasOutputRef.current = true;

    const trailingLive = liveChunksRef.current.filter(
      (item) => item.offset > latestHistoryOffset,
    );
    const segments: Uint8Array[] = historyState.chunks.map((chunk) => chunk.data);
    for (const live of trailingLive) {
      segments.push(live.data);
    }

    let cancelled = false;
    term.reset();
    for (let idx = 0; idx < segments.length; idx += 1) {
      const isLast = idx === segments.length - 1;
      term.write(
        segments[idx],
        isLast
          ? () => {
              if (cancelled || instance.current?.term !== term) return;
              const targetViewportY = Math.max(0, term.buffer.active.baseY - linesFromBottom);
              term.scrollToLine(targetViewportY);
            }
          : undefined,
      );
    }

    return () => {
      cancelled = true;
    };
  }, [taskId, historyState, historyVersion]);

  useLayoutEffect(() => {
    const term = instance.current?.term;
    if (!term) return;
    term.options.theme = resolveXtermTheme(palette, theme, canInput);
    term.options.disableStdin = !canInput;
    term.options.cursorBlink = canInput;
    term.options.scrollOnUserInput = !paused;
    term.options.scrollback = effectiveIsReadOnly ? READONLY_SCROLLBACK : INTERACTIVE_SCROLLBACK;
  }, [taskId, palette, theme, canInput, paused, effectiveIsReadOnly]);

  useLayoutEffect(() => {
    const term = instance.current?.term;
    if (!term) return;
    const prev = lastFontRef.current;
    const changed =
      prev.fontFamily !== effectiveFontFamily ||
      prev.fontSize !== effectiveFontSize ||
      prev.fontRevision !== effectiveFontRevision;
    if (!changed) return;

    const onlyRevisionChanged =
      prev.fontFamily === effectiveFontFamily &&
      prev.fontSize === effectiveFontSize &&
      prev.fontRevision !== effectiveFontRevision;

    lastFontRef.current = {
      fontFamily: effectiveFontFamily,
      fontSize: effectiveFontSize,
      fontRevision: effectiveFontRevision,
    };
    if (onlyRevisionChanged) {
      // 内置 .woff2 首帧异步就绪时字族字符串未变；通过一次轻量变更通知 OptionsService 强制触发 CharSizeService 重测字符宽
      term.options.fontFamily = `${effectiveFontFamily} `;
    }
    term.options.fontFamily = effectiveFontFamily;
    term.options.fontSize = effectiveFontSize;
    clearActiveTerminalWebglAtlas(taskId);

    if (!current.current.visible) {
      fontDirtyRef.current = true;
      return;
    }

    const frame = requestAnimationFrame(() => {
      clearActiveTerminalWebglAtlas(taskId);
      measureTriggerRef.current?.();
    });
    return () => cancelAnimationFrame(frame);
  }, [taskId, effectiveFontFamily, effectiveFontSize, effectiveFontRevision]);

  useLayoutEffect(() => {
    const viewport = host.current;
    const terminal = instance.current;
    if (!visible || !viewport || !terminal) {
      measureTriggerRef.current = null;
      return;
    }

    const { term, fit } = terminal;
    let disposed = false;
    let releaseWebgl: (() => void) | undefined;
    let debounce: ReturnType<typeof setTimeout> | undefined;
    let inFlight = false;
    let pendingResize = false;
    let lastSent: string | undefined;

    const synchronizeSize = () => {
      // 只读与不可调尺寸任务仅做本地 fit 折行，严禁调用 resizeTask / ResizePty
      if (
        disposed ||
        current.current.isReadOnly ||
        !current.current.canResizeViewport ||
        !current.current.canAttach ||
        !current.current.ownsViewport
      ) {
        return;
      }
      const state = useTerminalStore.getState();
      const clientId = useConnectionStore.getState().connection.clientId;
      const task = findTaskInStore(state, taskId);
      const owner = state.viewportOwners[taskId] ?? task?.viewportOwnerClientId;
      if (
        !task ||
        !clientId ||
        owner !== clientId ||
        task.status !== 'TASK_STATUS_RUNNING' ||
        !resolveTaskCapabilities(task).canResizeViewport
      ) {
        return;
      }
      const { cols, rows } = term;
      const known = state.taskSizes[taskId] ?? task;
      const size = `${cols}x${rows}`;
      if (inFlight) {
        pendingResize = true;
        return;
      }
      if (size === lastSent || (!lastSent && known.cols === cols && known.rows === rows)) return;
      inFlight = true;
      lastSent = size;
      void state
        .resizeTask(taskId, cols, rows)
        .then((response) => {
          if (!response.ok) lastSent = undefined;
        })
        .catch(() => {
          lastSent = undefined;
        })
        .finally(() => {
          inFlight = false;
          if (!pendingResize) return;
          pendingResize = false;
          synchronizeSize();
        });
    };

    const measure = () => {
      if (disposed) return;
      if (!safeFit(viewport, fit)) {
        releaseWebgl?.();
        releaseWebgl = undefined;
        return;
      }
      releaseWebgl ??= acquireTerminalWebgl(
        taskId,
        () => new WebglAddon(),
        (addon) => loadTerminalWebgl(term, addon),
      );
      if (fontDirtyRef.current) {
        fontDirtyRef.current = false;
        clearActiveTerminalWebglAtlas(taskId);
      }
      synchronizeSize();
    };
    measureTriggerRef.current = measure;
    const frame = requestAnimationFrame(measure);
    void document.fonts?.ready.then(() => {
      if (disposed) return;
      // 确保字体集解码完毕后重新测量单字符像素宽度，避免首帧沿用回退等宽字体度量
      const activeFamily = current.current.fontFamily || DEFAULT_XTERM_FONT_FAMILY;
      term.options.fontFamily = `${activeFamily} `;
      term.options.fontFamily = activeFamily;
      clearActiveTerminalWebglAtlas(taskId);
      measure();
    });
    const observer = new ResizeObserver(() => {
      clearTimeout(debounce);
      debounce = setTimeout(measure, 80);
    });
    observer.observe(viewport);
    return () => {
      disposed = true;
      measureTriggerRef.current = null;
      cancelAnimationFrame(frame);
      clearTimeout(debounce);
      observer.disconnect();
      releaseWebgl?.();
    };
  }, [taskId, visible, ownsViewport, canAttach, effectiveCanResizeViewport, effectiveIsReadOnly]);

  return {
    host,
    focus: () => instance.current?.term.focus(),
    follow: () => instance.current?.term.scrollToBottom(),
    hasOutput: () => hasOutputRef.current,
    dimensions: () => {
      const proposed = instance.current?.fit.proposeDimensions();
      return proposed &&
        (host.current?.clientWidth ?? 0) >= 40 &&
        (host.current?.clientHeight ?? 0) >= 40
        ? proposed
        : { cols: instance.current?.term.cols ?? 80, rows: instance.current?.term.rows ?? 24 };
    },
    search: (query: string, direction: 'next' | 'prev', searchOptions: ISearchOptions) => {
      const terminal = instance.current;
      if (!terminal) return false;
      if (!query) {
        terminal.clearSearch();
        return false;
      }
      const search = direction === 'next' ? terminal.search.findNext : terminal.search.findPrevious;
      return search.call(terminal.search, query, {
        ...searchOptions,
        decorations: VERDOR_XTERM_SEARCH[palette][theme],
      });
    },
    clearSearch: () => instance.current?.clearSearch(),
    clear: () => instance.current?.term.clear(),
    readTailLines: (maxLines = 40): { totalLines: number; text: string } => {
      const term = instance.current?.term;
      if (!term) return { totalLines: 0, text: '' };
      const buffer = term.buffer.active;
      const total = buffer.length;
      const start = Math.max(0, total - maxLines);
      const collected: string[] = [];
      for (let i = start; i < total; i += 1) {
        const line = buffer.getLine(i);
        if (line) {
          collected.push(line.translateToString(true));
        }
      }
      while (collected.length > 0 && collected[collected.length - 1]?.trim() === '') {
        collected.pop();
      }
      return { totalLines: total, text: collected.join('\n').trim() };
    },
  };
}
