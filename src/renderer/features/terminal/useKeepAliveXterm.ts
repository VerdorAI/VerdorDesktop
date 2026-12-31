/**
 * `[Renderer]` 保活 `@xterm/xterm` 实例管理 Hook、引用计数式后台流订阅与非 PTY 换行策略模块。
 *
 * @remarks
 * 承接 `design/0012`（交互式终端 Keep-Alive 与多端视口归属）、`design/0081`（读写分流、大日志 256 KiB 尾部续流、
 * 只读历史分片正序重放与三层不可交互防线）、`research/0007`（离屏 DOM 保留与单槽位 WebGL 回收）
 * 及 `incidents/0017`（卸载时释放 `Terminal`、输入/输出订阅、WebGL 上下文与 `ResizeObserver` 防内存泄漏）。
 */

import { useEffect, useLayoutEffect, useRef } from 'react';
import { Terminal, type IMarker, type ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon, type ISearchOptions } from '@xterm/addon-search';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import '@xterm/xterm/css/xterm.css';
import {
  inferTaskCategory,
  inferTaskLogFormat,
  isNonPtyTaskCategory,
  isTaskStatusTerminal,
  resolveTaskCapabilities,
  type BackgroundTaskSummary__Output,
  type TaskCategory__Output,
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

/** {@link useKeepAliveXterm} 配置选项。 */
export interface KeepAliveOptions {
  /** 目标后台任务 ID。 */
  taskId: string;
  /** 可选显式绑定的目标设备节点 ID（如设置弹窗跨节点认证终端）；省略时跟随终端活跃节点。 */
  nodeId?: string;
  /** 当前终端槽位是否可见；不可见时释放独占 WebGL 上下文并暂停尺寸上报。 */
  visible: boolean;
  /** 当前连接状态是否允许附着实时流或拉取持久化日志。 */
  canAttach: boolean;
  /** 综合能力、归属、解锁与运行态后的实时键盘可写状态。 */
  canInput: boolean;
  /** 任务能力是否允许写入标准输入（所有只读、外部与历史任务恒为 `false`）。 */
  canWriteInput?: boolean;
  /** 任务能力是否允许向后端同步终端尺寸。 */
  canResizeViewport?: boolean;
  /** 是否允许此视口实例向后端上报 `ResizePty`（双分栏同看同一任务时由副分栏关闭以防尺寸震荡）。 @defaultValue true */
  allowRemoteResize?: boolean;
  /** 是否启用独占 WebGL 渲染加速；内嵌代码块抽屉应设为 `false` 防止抢占主终端槽位（P0-11）。 @defaultValue true */
  enableWebgl?: boolean;
  /** 是否为内嵌轻量模式（抑制 `⌘F` 劫持、交由外层容器控制焦点与边框，P0-11）。 @defaultValue false */
  embedded?: boolean;
  /** 是否属于强只读任务（`!canWriteInput && !canResizeViewport`）。 */
  isReadOnly?: boolean;
  /** 任务物理分类（用于区分真实 PTY 与非 PTY 管道/观测日志的 `convertEol` 策略）。 */
  taskCategory?: TaskCategory__Output;
  /** 可选显式覆写终端换行转换策略（将裸 `\n` 归位至第 0 列）；省略时按 `taskCategory` 推导。 */
  convertEol?: boolean;
  /** 任务当前状态（用于读写分流与终态守卫）。 */
  taskStatus?: TaskStatus__Output;
  /** 任务日志格式（仅 `ANSI_STREAM` 走终端流或历史日志分片）。 */
  taskLogFormat?: TaskLogFormat__Output;
  /** 任务已知持久化日志总字节数（超过 256 KiB 时先拉尾部再续流）。 */
  logSizeBytes?: string;
  /** 当前客户端是否持有该任务的视口控制权。 */
  ownsViewport: boolean;
  /** 是否暂停自动滚底（暂停时使用 `IMarker` 锚定当前阅读行）。 */
  paused: boolean;
  /** 当前明暗主题。 */
  theme: 'dark' | 'light';
  /** 当前配色（缺省为 `moon` 月下竹影）。 */
  palette?: ColorPalette;
  /** 终端代码字体族；省略时使用默认 JetBrains Mono 回退栈。 */
  fontFamily?: string;
  /** 终端字号（像素）。 @defaultValue 12 */
  fontSize?: number;
  /** 字体异步加载修订号；递增时强制重测字符宽并清理 WebGL 纹理图集。 */
  fontRevision?: number;
  /** 后端任务初始列数（缺省回退 `80`）。 */
  cols: number;
  /** 后端任务初始行数（缺省回退 `24`）。 */
  rows: number;
  /** 写入终端标准输入被拒绝或失败时的错误回调。 */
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

/**
 * 按 `${nodeId}::${taskId}` 引用计数协调 `WatchBackground` 实时流启停。
 *
 * @remarks
 * 供 `useKeepAliveXterm` 与 `AcpAuthDialog` 共用同一引用计数表，避免折叠/卸载内嵌 `<XtermViewport>`
 * 时误调 `releaseWatchTask` / `unwatchBackground` 掐断仍在后台解析链接的认证终端流（DSK-02）。
 */
export function acquireTerminalWatch(taskId: string, nodeId?: string | null): () => void {
  const cleanTaskId = taskId.trim();
  if (!cleanTaskId) return () => {};
  const explicit = (nodeId ?? '').trim();
  const storeState = useTerminalStore.getState();
  const connState = useConnectionStore.getState();
  const resolvedNodeId =
    explicit && explicit !== 'default'
      ? explicit
      : storeState.activeNodeId && storeState.activeNodeId !== 'default'
        ? storeState.activeNodeId
        : connState.focusedNodeId || connState.activeNodeId || 'default';
  const watchKey = `${resolvedNodeId}::${cleanTaskId}`;
  watchUsers.set(watchKey, (watchUsers.get(watchKey) ?? 0) + 1);
  if (typeof storeState.ensureWatchTask === 'function') {
    void storeState.ensureWatchTask(cleanTaskId, resolvedNodeId);
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const nextCount = (watchUsers.get(watchKey) ?? 1) - 1;
    if (nextCount > 0) {
      watchUsers.set(watchKey, nextCount);
      return;
    }
    watchUsers.delete(watchKey);
    const currentStore = useTerminalStore.getState();
    const currentConn = useConnectionStore.getState();
    const currentConcrete =
      currentStore.activeNodeId && currentStore.activeNodeId !== 'default'
        ? currentStore.activeNodeId
        : currentConn.focusedNodeId || currentConn.activeNodeId || 'default';
    if (resolvedNodeId === 'default' && currentConcrete !== 'default') {
      if ((watchUsers.get(`${currentConcrete}::${cleanTaskId}`) ?? 0) > 0) {
        return;
      }
    } else if (resolvedNodeId !== 'default' && resolvedNodeId === currentConcrete) {
      if ((watchUsers.get(`default::${cleanTaskId}`) ?? 0) > 0) {
        return;
      }
    }
    if (typeof currentStore.releaseWatchTask === 'function') {
      void currentStore.releaseWatchTask(cleanTaskId, resolvedNodeId);
    }
  };
}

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

function isTargetActiveTerminalNode(state: TerminalStoreState, nodeId?: string | null): boolean {
  const clean = (nodeId ?? '').trim();
  if (!clean || clean === 'default') return true;
  const conn = useConnectionStore.getState();
  const resolvedActive =
    state.activeNodeId && state.activeNodeId !== 'default'
      ? state.activeNodeId
      : (conn.focusedNodeId || conn.activeNodeId || '').trim() || 'default';
  return resolvedActive === 'default' || resolvedActive === clean;
}

function findTaskInBucket(
  bucket: Pick<TerminalStoreState, 'tasks' | 'sessionTasksBySessionId'>,
  taskId: string,
): BackgroundTaskSummary__Output | undefined {
  let found = bucket.tasks.find((item) => item.taskId === taskId);
  for (const list of Object.values(bucket.sessionTasksBySessionId)) {
    const candidate = list.find((item) => item.taskId === taskId);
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

function findTaskInStore(
  state: TerminalStoreState,
  taskId: string,
  nodeId?: string | null,
): BackgroundTaskSummary__Output | undefined {
  const cleanNode = (nodeId ?? '').trim();
  if (cleanNode && cleanNode !== 'default' && !isTargetActiveTerminalNode(state, cleanNode)) {
    const scopedBucket = state.byNode[cleanNode];
    if (scopedBucket) {
      const scopedHit = findTaskInBucket(scopedBucket, taskId);
      if (scopedHit) return scopedHit;
    }
  }
  return findTaskInBucket(state, taskId);
}

function readNodeScopedTerminalMeta(
  state: TerminalStoreState,
  taskId: string,
  nodeId?: string | null,
) {
  const cleanNode = (nodeId ?? '').trim();
  if (cleanNode && cleanNode !== 'default' && !isTargetActiveTerminalNode(state, cleanNode)) {
    const scopedBucket = state.byNode[cleanNode];
    if (scopedBucket) {
      return {
        viewportOwner: scopedBucket.viewportOwners[taskId] ?? state.viewportOwners[taskId],
        taskSize: scopedBucket.taskSizes[taskId] ?? state.taskSizes[taskId],
        unlocked: Boolean(
          scopedBucket.unlockedAgentTaskIds[taskId] ?? state.unlockedAgentTaskIds[taskId],
        ),
      };
    }
  }
  return {
    viewportOwner: state.viewportOwners[taskId],
    taskSize: state.taskSizes[taskId],
    unlocked: Boolean(state.unlockedAgentTaskIds[taskId]),
  };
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

/**
 * 推导 `@xterm/xterm` 实例是否应启用 `convertEol`（将裸 `\n` 归位至第 0 列，消除非 PTY 日志阶梯缩进）。
 *
 * @remarks
 * - 显式传入 `convertEol` 时优先采用；
 * - 非 PTY 管道与外部观测命令（`TASK_CATEGORY_ACP_HOSTED_TERMINAL`、`TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND` 等）
 *   无论处于运行中实时态还是已结束历史回放态均返回 `true`；
 * - 真实伪终端（`TASK_CATEGORY_USER_PTY`、`TASK_CATEGORY_AGENT_PTY`）返回 `false`，避免破坏全屏 TUI 的裸 `LF` 光标语义；
 * - 分类缺失时若为运行中只读任务，仍按非 PTY 兜底返回 `true`。
 */
export function shouldConvertTerminalEol(options: {
  convertEol?: boolean;
  taskCategory?: TaskCategory__Output;
  isReadOnly?: boolean;
  taskStatus?: TaskStatus__Output;
}): boolean {
  if (typeof options.convertEol === 'boolean') {
    return options.convertEol;
  }
  if (options.taskCategory && options.taskCategory !== 'TASK_CATEGORY_UNSPECIFIED') {
    return isNonPtyTaskCategory(options.taskCategory);
  }
  return Boolean(options.isReadOnly && !isTaskStatusTerminal(options.taskStatus));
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
  const explicitNodeId = (options.nodeId ?? '').trim();
  const terminalActiveNodeId = useTerminalStore((state) => state.activeNodeId);
  const connectionNodeId = useConnectionStore(
    (state) => state.focusedNodeId || state.activeNodeId,
  );
  const effectiveNodeId =
    explicitNodeId && explicitNodeId !== 'default'
      ? explicitNodeId
      : terminalActiveNodeId && terminalActiveNodeId !== 'default'
        ? terminalActiveNodeId
        : connectionNodeId || 'default';

  const storeTaskSnapshot = findTaskInStore(useTerminalStore.getState(), taskId, effectiveNodeId);
  const effectiveTaskCategory: TaskCategory__Output | undefined =
    options.taskCategory ??
    (storeTaskSnapshot ? inferTaskCategory(storeTaskSnapshot) : undefined);
  const effectiveTaskStatus: TaskStatus__Output =
    options.taskStatus ?? storeTaskSnapshot?.status ?? 'TASK_STATUS_RUNNING';
  const effectiveConvertEol = shouldConvertTerminalEol({
    convertEol: options.convertEol,
    taskCategory: effectiveTaskCategory,
    isReadOnly: effectiveIsReadOnly,
    taskStatus: effectiveTaskStatus,
  });
  const effectiveLogFormat: TaskLogFormat__Output =
    options.taskLogFormat ??
    (storeTaskSnapshot ? inferTaskLogFormat(storeTaskSnapshot) : 'TASK_LOG_FORMAT_ANSI_STREAM');
  const effectiveFontFamily = options.fontFamily || DEFAULT_XTERM_FONT_FAMILY;
  const effectiveFontSize = options.fontSize || 12;
  const effectiveFontRevision = options.fontRevision ?? 0;

  const historyState = useTerminalStore((state) =>
    explicitNodeId && explicitNodeId !== 'default' && !isTargetActiveTerminalNode(state, explicitNodeId)
      ? state.byNode[explicitNodeId]?.historyByTaskId[taskId]
      : state.historyByTaskId[taskId],
  );
  const historyVersion = historyState?.version ?? 0;

  const host = useRef<HTMLDivElement>(null);
  const instance = useRef<TerminalInstance>(null);
  const current = useRef({
    ...options,
    effectiveNodeId,
    canWriteInput: effectiveCanWriteInput,
    canResizeViewport: effectiveCanResizeViewport,
    isReadOnly: effectiveIsReadOnly,
    taskCategory: effectiveTaskCategory,
    convertEol: effectiveConvertEol,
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
  const lastWrittenLiveOffsetRef = useRef<bigint>(0n);
  const lastAppliedHistoryVersionRef = useRef(0);
  const appliedHistoryLatestOffsetRef = useRef<bigint>(0n);
  const lastConcreteNodeIdRef = useRef<string | null>(null);

  useLayoutEffect(() => {
    current.current = {
      ...options,
      effectiveNodeId,
      canWriteInput: effectiveCanWriteInput,
      canResizeViewport: effectiveCanResizeViewport,
      isReadOnly: effectiveIsReadOnly,
      taskCategory: effectiveTaskCategory,
      convertEol: effectiveConvertEol,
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
    lastWrittenLiveOffsetRef.current = 0n;
    lastAppliedHistoryVersionRef.current = 0;
    appliedHistoryLatestOffsetRef.current = 0n;
    lastConcreteNodeIdRef.current = null;

    const term = new Terminal({
      cols: initial.cols || 80,
      rows: initial.rows || 24,
      scrollback: initial.isReadOnly ? READONLY_SCROLLBACK : INTERACTIVE_SCROLLBACK,
      fontFamily: initialFontFamily,
      fontSize: initialFontSize,
      lineHeight: 1.15,
      allowProposedApi: true,
      convertEol: initial.convertEol,
      cursorBlink: initial.canInput,
      disableStdin: !initial.canInput,
      scrollOnUserInput: !initial.paused,
      overviewRuler: { width: 10 },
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
        if (current.current.embedded) {
          return true;
        }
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

    // 无条件注册 onData，依靠回调内实时能力与视口所有权守卫动态拦截只读输入，避免初始 UNSPECIFIED 升 RUNNING 或跨节点复用 taskId 后键盘输入死锁
    const input = term.onData((data) => {
      if (
        current.current.isReadOnly ||
        !current.current.canWriteInput ||
        !current.current.canInput
      ) {
        return;
      }
      const targetNode = current.current.effectiveNodeId;
      const state = useTerminalStore.getState();
      const clientId = useConnectionStore.getState().connection.clientId;
      const task = findTaskInStore(state, taskId, targetNode);
      const meta = readNodeScopedTerminalMeta(state, taskId, targetNode);
      const owner = meta.viewportOwner ?? task?.viewportOwnerClientId;
      if (
        !task ||
        !clientId ||
        owner !== clientId ||
        task.status !== 'TASK_STATUS_RUNNING' ||
        !resolveTaskCapabilities(task).canWriteInput ||
        (inferTaskCategory(task) === 'TASK_CATEGORY_AGENT_PTY' && !meta.unlocked)
      ) {
        return;
      }
      void state
        .writeInput(taskId, data, targetNode)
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
      input.dispose();
      term.dispose();
      instance.current = null;
    };
  }, [taskId]);

  // 实时输出直写订阅随 (taskId, effectiveNodeId) 动态重绑，不销毁保活 Terminal 实例且按偏移严格去重
  useLayoutEffect(() => {
    const terminal = instance.current;
    if (!terminal) return;
    const { term } = terminal;
    if (effectiveNodeId !== 'default') {
      if (lastConcreteNodeIdRef.current && lastConcreteNodeIdRef.current !== effectiveNodeId) {
        // 两个不同真实节点间切换同名 taskId：清空旧节点画布与偏移水位，避免残留屏幕或吞掉新节点低偏移输出
        term.reset();
        term.options.convertEol = current.current.convertEol;
        liveChunksRef.current = [];
        liveBytesRef.current = 0;
        hasOutputRef.current = false;
        lastWrittenLiveOffsetRef.current = 0n;
        lastAppliedHistoryVersionRef.current = 0;
        appliedHistoryLatestOffsetRef.current = 0n;
      }
      lastConcreteNodeIdRef.current = effectiveNodeId;
    }

    let disposed = false;
    let anchor: IMarker | undefined;
    let writing = 0;

    const unsubscribe = useTerminalStore.getState().subscribeTaskOutput(
      taskId,
      (data, offset) => {
        const endOffset = parseBigIntSafe(offset);
        const watermark =
          appliedHistoryLatestOffsetRef.current > lastWrittenLiveOffsetRef.current
            ? appliedHistoryLatestOffsetRef.current
            : lastWrittenLiveOffsetRef.current;
        if (endOffset > 0n && endOffset <= watermark) {
          return;
        }
        if (endOffset > 0n && watermark > 0n) {
          const startOffset = endOffset - BigInt(data.byteLength);
          if (startOffset >= 0n && startOffset < watermark && endOffset > watermark) {
            const trimBytes = Number(watermark - startOffset);
            if (trimBytes >= data.byteLength) {
              return;
            }
            if (trimBytes > 0) {
              data = data.subarray(trimBytes);
            }
          }
        }
        if (endOffset > lastWrittenLiveOffsetRef.current) {
          lastWrittenLiveOffsetRef.current = endOffset;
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
      },
      !isTaskStatusTerminal(current.current.taskStatus),
      effectiveNodeId,
    );

    return () => {
      disposed = true;
      anchor?.dispose();
      unsubscribe();
    };
  }, [taskId, effectiveNodeId]);

  // 读写分流：活跃 ANSI_STREAM 才走 WatchBackground（大日志先拉 256 KiB 尾部续流），终态仅拉只读历史分片
  useEffect(() => {
    if (!canAttach || effectiveLogFormat !== 'TASK_LOG_FORMAT_ANSI_STREAM') return;
    const store = useTerminalStore.getState();

    if (isTaskStatusTerminal(effectiveTaskStatus)) {
      void store.loadTaskHistory(taskId, { tailBytes: LARGE_LOG_TAIL_BYTES, nodeId: effectiveNodeId });
      return;
    }

    if (effectiveTaskStatus !== 'TASK_STATUS_RUNNING') {
      return;
    }

    let cancelled = false;
    let releaseWatch: (() => void) | null = null;

    const startLiveWatch = () => {
      if (cancelled) return;
      const latestTask = findTaskInStore(useTerminalStore.getState(), taskId, effectiveNodeId);
      if (latestTask && isTaskStatusTerminal(latestTask.status)) return;
      releaseWatch = acquireTerminalWatch(taskId, effectiveNodeId);
    };

    const sizeBytes = parseBigIntSafe(current.current.logSizeBytes);
    const existingHistory = isTargetActiveTerminalNode(store, effectiveNodeId)
      ? store.historyByTaskId[taskId]
      : store.byNode[effectiveNodeId]?.historyByTaskId[taskId];
    if (sizeBytes > LARGE_LOG_TAIL_BIGINT && !existingHistory?.loaded) {
      void store
        .loadTaskHistory(taskId, { tailBytes: LARGE_LOG_TAIL_BYTES, nodeId: effectiveNodeId })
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
      releaseWatch?.();
      releaseWatch = null;
    };
  }, [taskId, effectiveNodeId, canAttach, effectiveTaskStatus, effectiveLogFormat]);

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
    let maxAppliedOffset = latestHistoryOffset;
    const segments: Uint8Array[] = historyState.chunks.map((chunk) => chunk.data);
    for (const live of trailingLive) {
      const liveStart = live.offset - BigInt(live.data.byteLength);
      let slice = live.data;
      if (liveStart < latestHistoryOffset && liveStart >= 0n) {
        const trim = Number(latestHistoryOffset - liveStart);
        if (trim >= live.data.byteLength) continue;
        slice = live.data.subarray(trim);
      }
      if (slice.byteLength === 0) continue;
      segments.push(slice);
      if (live.offset > maxAppliedOffset) {
        maxAppliedOffset = live.offset;
      }
    }
    lastWrittenLiveOffsetRef.current = maxAppliedOffset;

    let cancelled = false;
    term.reset();
    // 同步通过 WriteBuffer 顺序排入 RIS（ESC c），确保先前尚未排空的异步 term.write 不会在 reset 后残留双份输出
    term.write('\x1bc');
    // 防止早先输出中的 CSI 20 l 等模式序列覆盖非 PTY 任务的换行归位语义
    term.options.convertEol = current.current.convertEol;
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
    term.options.convertEol = effectiveConvertEol;
  }, [taskId, palette, theme, canInput, paused, effectiveIsReadOnly, effectiveConvertEol]);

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
      // 只读、不可调尺寸或双分栏从属副视口仅做本地 fit 折行，严禁调用 resizeTask / ResizePty
      if (
        disposed ||
        current.current.isReadOnly ||
        !current.current.canResizeViewport ||
        current.current.allowRemoteResize === false ||
        !current.current.canAttach ||
        !current.current.ownsViewport
      ) {
        return;
      }
      const targetNode = current.current.effectiveNodeId;
      const state = useTerminalStore.getState();
      const clientId = useConnectionStore.getState().connection.clientId;
      const task = findTaskInStore(state, taskId, targetNode);
      const meta = readNodeScopedTerminalMeta(state, taskId, targetNode);
      const owner = meta.viewportOwner ?? task?.viewportOwnerClientId;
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
      const known = meta.taskSize ?? task;
      const size = `${cols}x${rows}`;
      if (inFlight) {
        pendingResize = true;
        return;
      }
      if (size === lastSent || (!lastSent && known.cols === cols && known.rows === rows)) return;
      inFlight = true;
      lastSent = size;
      void state
        .resizeTask(taskId, cols, rows, targetNode)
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
      if (current.current.enableWebgl !== false) {
        releaseWebgl ??= acquireTerminalWebgl(
          taskId,
          () => new WebglAddon(),
          (addon) => loadTerminalWebgl(term, addon),
          () => {
            releaseWebgl = undefined;
          },
        );
      } else if (releaseWebgl) {
        releaseWebgl();
        releaseWebgl = undefined;
      }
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
  }, [
    taskId,
    visible,
    ownsViewport,
    canAttach,
    effectiveCanResizeViewport,
    effectiveIsReadOnly,
    options.enableWebgl,
  ]);

  // P0-11: 当 allowRemoteResize 从 false 跃迁为 true（如内联抽屉切往右侧终端）时，立即补发一次 resizeTerminal。
  const prevAllowRemoteResizeRef = useRef(options.allowRemoteResize !== false);
  useEffect(() => {
    const nextAllow = options.allowRemoteResize !== false;
    const prevAllow = prevAllowRemoteResizeRef.current;
    prevAllowRemoteResizeRef.current = nextAllow;
    if (!prevAllow && nextAllow && visible) {
      measureTriggerRef.current?.();
    }
  }, [options.allowRemoteResize, visible]);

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
