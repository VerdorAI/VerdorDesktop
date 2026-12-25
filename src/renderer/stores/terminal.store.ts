/**
 * `[Renderer]` 后台任务（BackgroundTask）分桶列表、只读历史日志分片、时间线事件与交互式 PTY 终端状态管理模块。
 *
 * @remarks
 * 管理工作区及会话作用域内的双桶后台任务（`tasks` 与 `sessionTasksBySessionId`）、
 * PTY 视口所有权（`viewportOwners`）、终端尺寸同步、历史日志有序分片（`historyByTaskId`）、
 * 结构化调度时间线（`timelineEventsByTaskId`）以及来自守护进程的增量背景帧应用。
 * 对应设计见 `design/0012` 与 `design/0081`。
 */

import { create } from 'zustand';
import {
  inferTaskCategory,
  inferTaskLogFormat,
  isTaskStatusActive,
  isTaskStatusTerminal,
  normalizeBackgroundTaskSummary,
  normalizeTaskTimelineEvent,
  resolveTaskCapabilities,
  type BackgroundTaskSummary__Output,
  type ControlBackgroundResponse__Output,
  type DeleteBackgroundTaskHistoryResponse__Output,
  type SerializedBackgroundFrame,
  type TaskCapabilities__Output,
  type TaskScope,
  type TaskTimelineEvent__Output,
} from '@shared/types/index';
import { extractProjectName } from '@/lib/format';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from './connection.store';
import { useWorkspaceStore } from './workspace.store';

// ==============================
// 权威状态、分类与能力推断函数重导出
// ==============================

export {
  inferTaskCategory,
  inferTaskLogFormat,
  isTaskStatusActive,
  isTaskStatusTerminal,
  resolveTaskCapabilities,
};

// ==============================
// 导出 Store 契约、选择器与实例
// ==============================

/**
 * 终端 PTY 二进制字节输出订阅回调（零 React 重渲染直写 xterm 通道，`design/0012`）。
 */
export type PtyOutputListener = (chunk: Uint8Array, offset: number) => void;

/**
 * 后台任务历史日志单个有序分片（按偏移升序排列，用于 `term.reset()` + 正序重放）。
 */
export interface TaskHistoryChunk {
  /** 本分片在日志文件中的起始字节偏移（含，`uint64` 十进制字符串）。 */
  startOffset: string;
  /** 本分片在日志文件中的结束字节偏移（不含，`uint64` 十进制字符串）。 */
  endOffset: string;
  /** 拷贝隔离后的原始 ANSI/UTF-8 字节分片。 */
  data: Uint8Array;
}

/**
 * 单个后台任务的历史日志加载态与有序分片缓存（独立于单调递增的实时 `ptyOutputSink`）。
 */
export interface TaskHistoryState {
  /** 按起始偏移升序排列的无重叠日志分片列表。 */
  chunks: TaskHistoryChunk[];
  /** 服务端文件当前可读取的最早字节偏移（滚动截断时可能大于 `'0'`）。 */
  earliestAvailableOffset: string;
  /** 本地已加载日志的最早起始字节偏移。 */
  oldestLoadedOffset: string;
  /** 本地已加载日志的最新结束字节偏移（可用于活跃任务接续 `WatchBackground`）。 */
  latestLoadedOffset: string;
  /** 是否仍有更早日志可供向前分页加载。 */
  hasMoreBefore: boolean;
  /** 是否正在执行首次/强制尾部历史加载。 */
  loading: boolean;
  /** 是否正在向前加载更早历史分片。 */
  loadingEarlier: boolean;
  /** 是否已完成至少一次历史加载。 */
  loaded: boolean;
  /** 单调递增修订号：每次首次加载或向前头插分片时自增，供 xterm 执行 `reset()` + 重放。 */
  version: number;
  /** 最近一次历史加载错误摘要（可选）。 */
  error?: string;
}

/**
 * 合并当前上下文可见的工作区任务与会话分桶任务，按 `taskId` 去重并优先保留最新 `updatedUnixMs`。
 *
 * @remarks
 * 同时兼容历史单测直接通过 `useTerminalStore.setState({ tasks: [...] })` 注入会话任务的写法：
 * - `state.tasks` 中工作区任务按 `workspaceRoot` 过滤（省略 `workspaceRoot` 时全量保留，传空字符串 `''` 时仅匹配空根目录）；
 * - `state.tasks` 中会话级任务仅在匹配 `sessionId` 时纳入；
 * - `state.sessionTasksBySessionId[sessionId]` 全部纳入，并在 `updatedUnixMs` 相等时优先于 `state.tasks`。
 */
export function selectMergedTasksForContext(
  state: Pick<TerminalStoreState, 'tasks' | 'sessionTasksBySessionId'>,
  sessionId?: string | null,
  workspaceRoot?: string | null,
): BackgroundTaskSummary__Output[] {
  const byId = new Map<string, BackgroundTaskSummary__Output>();

  const upsertCandidate = (candidate: BackgroundTaskSummary__Output, preferOnTie: boolean) => {
    const existing = byId.get(candidate.taskId);
    if (!existing) {
      byId.set(candidate.taskId, candidate);
      return;
    }
    const prevTs = parseOffsetBigInt(existing.updatedUnixMs);
    const nextTs = parseOffsetBigInt(candidate.updatedUnixMs);
    if (nextTs > prevTs || (preferOnTie && nextTs === prevTs)) {
      byId.set(candidate.taskId, candidate);
    }
  };

  const hasWsFilter = workspaceRoot !== undefined && workspaceRoot !== null;
  for (const task of state.tasks) {
    if (task.scope === 'TASK_SCOPE_SESSION') {
      if (sessionId && task.sessionId === sessionId) {
        upsertCandidate(task, false);
      }
      continue;
    }
    if (!hasWsFilter) {
      upsertCandidate(task, false);
    } else if (workspaceRoot === '') {
      if (task.workspaceRoot === '') {
        upsertCandidate(task, false);
      }
    } else if (task.workspaceRoot === workspaceRoot) {
      upsertCandidate(task, false);
    }
  }

  if (sessionId) {
    const sessionBucket = state.sessionTasksBySessionId[sessionId] ?? [];
    for (const task of sessionBucket) {
      upsertCandidate(task, true);
    }
  }

  return Array.from(byId.values());
}

/** 单节点后台任务与终端隔离分桶。 */
export interface TerminalNodeBucket {
  readonly tasks: BackgroundTaskSummary__Output[];
  readonly sessionTasksBySessionId: Record<string, BackgroundTaskSummary__Output[]>;
  readonly historyByTaskId: Record<string, TaskHistoryState>;
  readonly timelineEventsByTaskId: Record<string, TaskTimelineEvent__Output[]>;
  readonly activeTaskId: string | null;
  readonly viewportOwners: Record<string, string>;
  readonly taskSizes: Record<string, { cols: number; rows: number }>;
  readonly latestOffsets: Record<string, string>;
  readonly detectedLocalUrls: Record<string, string>;
  readonly unlockedAgentTaskIds: Record<string, boolean>;
  readonly scrollPausedTaskIds: Record<string, boolean>;
  readonly watchedTaskIds: Record<string, boolean>;
  readonly searchOpenByTaskId: Record<string, boolean>;
}

/**
 * 终端与后台任务状态库（{@link useTerminalStore}）的状态字段与操作契约。
 */
export interface TerminalStoreState {
  /** 当前投影到顶层的活跃节点标识。 */
  activeNodeId: string;
  /** 按节点 ID 隔离的后台任务与终端分桶映射表。 */
  byNode: Record<string, TerminalNodeBucket>;
  /** 工作区级后台任务与用户终端列表（同时向后兼容直接写入的视图）。 */
  tasks: BackgroundTaskSummary__Output[];
  /** 按会话 ID 独立分桶的会话级后台任务、外部异步命令与定时/自动化投影映射表。 */
  sessionTasksBySessionId: Record<string, BackgroundTaskSummary__Output[]>;
  /** 按任务 ID 缓存的历史日志有序分片与加载状态映射表。 */
  historyByTaskId: Record<string, TaskHistoryState>;
  /** 按任务 ID 缓存的结构化时间线事件列表（按 `eventId` 去重）。 */
  timelineEventsByTaskId: Record<string, TaskTimelineEvent__Output[]>;
  /** 当前选中的终端任务 ID；列表为空时为 `null`。 */
  activeTaskId: string | null;
  /** 终端面板/抽屉是否处于展开状态。 */
  drawerOpen: boolean;
  /** 终端抽屉高度（像素），受限幅于 `[160, 600]` 之间。 */
  drawerHeight: number;
  /** 各任务 ID 对应的当前 PTY 视口占用客户端 ID 映射表。 */
  viewportOwners: Record<string, string>;
  /** 各任务 ID 最近记录的终端行列尺寸映射表。 */
  taskSizes: Record<string, { cols: number; rows: number }>;
  /** 各任务 ID 已接收的最后一条输出字节偏移量字符串映射表。 */
  latestOffsets: Record<string, string>;
  /** 终端中点击过或服务端识别出的任务本地预览地址。 */
  detectedLocalUrls: Record<string, string>;
  recordLocalUrl: (taskId: string, url: string) => void;
  /** 已手动解锁允许介入输入的 Agent 后台任务 ID 集合。 */
  unlockedAgentTaskIds: Record<string, boolean>;
  /** 已暂停自动滚屏跟随的任务 ID 集合。 */
  scrollPausedTaskIds: Record<string, boolean>;
  /** 当前已启动 `WatchBackground` 实时流订阅的任务 ID 集合。 */
  watchedTaskIds: Record<string, boolean>;
  /** 当前打开终端内 `⌘F` 搜索栏的任务 ID 集合。 */
  searchOpenByTaskId: Record<string, boolean>;

  /**
   * 原子水合指定会话的后台任务分桶（来自快照、重连附着或定向刷新），绝不冲刷工作区任务。
   */
  hydrateSessionTasks: (sessionId: string, sessionTasks: BackgroundTaskSummary__Output[]) => void;
  /**
   * 单条实时 upsert 会话级或工作区级后台任务（响应 `SessionServerFrame.backgroundTaskUpdated`）。
   */
  upsertSessionTask: (task: BackgroundTaskSummary__Output) => void;
  /**
   * 拉取指定会话的全部后台任务（含历史与关联自动化），带单调代次防切会话迟到响应覆盖。
   */
  refreshSessionTasks: (sessionId: string) => Promise<BackgroundTaskSummary__Output[]>;
  /**
   * 刷新指定工作区根目录下的工作区级任务，绝不冲刷 `sessionTasksBySessionId`。
   */
  refreshWorkspaceTasks: (workspaceRoot: string) => Promise<BackgroundTaskSummary__Output[]>;
  /**
   * 兼容入口：刷新后台任务列表并同步视口归属与最新尺寸。
   *
   * @remarks
   * 传入 `req.sessionId` 时同步写入 `sessionTasksBySessionId[req.sessionId]`；
   * 无参调用仅刷新工作区/全局槽位，绝不清空 `sessionTasksBySessionId`。
   */
  refreshTasks: (req?: {
    sessionId?: string;
    workspaceRoot?: string;
    scope?: TaskScope;
    includeHistorical?: boolean;
    includeAutomations?: boolean;
  }) => Promise<BackgroundTaskSummary__Output[]>;
  /**
   * 加载指定任务的尾部历史日志分片（默认 256 KiB）与结构化时间线事件，并同步推进续流偏移。
   */
  loadTaskHistory: (
    taskId: string,
    opts?: { tailBytes?: number; force?: boolean },
  ) => Promise<TaskHistoryState | null>;
  /**
   * 向前分页加载更早历史日志并头插至有序分片列表（过滤重叠区并递增 `version`）。
   */
  loadEarlierHistory: (
    taskId: string,
    chunkBytes?: number,
  ) => Promise<TaskHistoryState | null>;
  /**
   * 删除指定已结束后台任务的历史持久化记录与本地缓存；若正选中该任务则自动切至下一可用任务。
   */
  deleteTaskHistory: (taskId: string) => Promise<DeleteBackgroundTaskHistoryResponse__Output>;
  /** 切换当前聚焦查看的任务 ID（传 `null` 取消选中）。 */
  setActiveTask: (taskId: string | null) => void;
  /** 设置终端抽屉展开或收起状态，并异步持久化至桌面偏好配置。 */
  setDrawerOpen: (open: boolean) => void;
  /** 设置终端抽屉高度（自动四舍五入并限幅于 `[160, 600]`），同时异步持久化至偏好配置。 */
  setDrawerHeight: (height: number) => void;
  /**
   * 在指定工作区创建新的用户交互式 Shell 终端并自动聚焦展开。
   */
  createUserTerminal: (req: {
    workspaceRoot: string;
    shell?: string;
    cols: number;
    rows: number;
    title?: string;
  }) => Promise<BackgroundTaskSummary__Output>;
  /** 向指定任务的 PTY 写入标准输入文本或字节分片。 */
  writeInput: (
    taskId: string,
    data: string | Uint8Array,
  ) => Promise<ControlBackgroundResponse__Output>;
  /** 通知后端调整指定任务 PTY 的列数与行数。 */
  resizeTask: (
    taskId: string,
    cols: number,
    rows: number,
  ) => Promise<ControlBackgroundResponse__Output>;
  /** 声明当前客户端接管指定任务的活跃视口尺寸控制权。 */
  claimViewport: (
    taskId: string,
    cols: number,
    rows: number,
  ) => Promise<ControlBackgroundResponse__Output>;
  /**
   * 终止指定后台任务或终端进程并刷新对应任务分桶。
   */
  killTask: (taskId: string, force?: boolean) => Promise<ControlBackgroundResponse__Output>;
  /**
   * 消费来自守护进程的增量背景任务帧事件（输出直写、尺寸、视口、状态迁移与时间线事件）。
   */
  applyBackgroundFrame: (frame: SerializedBackgroundFrame & { readonly nodeId?: string }) => void;
  /**
   * 处理 `WatchBackground` 流级异常：释放对应定时监控并移除活跃订阅；
   * 若底层返回 `NOT_FOUND` 则复用终态保护收敛运行态任务，杜绝 60s 无意义心跳超时重连循环。
   */
  handleBackgroundStreamError: (taskId: string, error: string, nodeId?: string) => void;
  /** 确保指定后台任务已启动 `WatchBackground`（终态与结构化时间线任务自动跳过）。 */
  ensureWatchTask: (taskId: string, nodeId?: string) => Promise<void>;
  /** 释放指定后台任务的 `WatchBackground` 流订阅。 */
  releaseWatchTask: (taskId: string, nodeId?: string) => Promise<void>;
  /** 注册指定任务的原始字节直写回调，返回幂等注销函数。 */
  subscribeTaskOutput: (taskId: string, listener: PtyOutputListener, replay?: boolean) => () => void;
  /** 切换指定 Agent 后台任务的键盘介入解锁状态。 */
  setAgentInputUnlocked: (taskId: string, unlocked: boolean) => void;
  /** 切换指定终端任务的暂停滚屏标志。 */
  toggleScrollPaused: (taskId: string) => void;
  /** 开关指定终端任务的 `⌘F` 搜索栏状态。 */
  setSearchOpen: (taskId: string, open: boolean) => void;
  /** 将顶层字段原子切换投影至目标节点分桶（无损保留其他节点状态）。 */
  projectNode: (nodeId: string) => void;
  /** 单节点断连时仅清理该节点的任务分桶、流监听与输出缓冲（保留其他在线节点）。 */
  resetNode: (nodeId: string) => void;
  /** 清空任务列表、分桶缓存、历史分片、选中态与流式偏移（保留本地抽屉开关与高度偏好）。 */
  reset: () => void;
}

function resolveTerminalNodeId(explicit?: string | null): string {
  const clean = (explicit ?? '').trim();
  if (clean) return clean;
  const conn = useConnectionStore.getState();
  return conn.focusedNodeId || conn.activeNodeId || 'default';
}

function getScopedTerminalClient(nodeId?: string | null) {
  const client = getVerdorClient();
  const clean = (nodeId ?? '').trim();
  if (clean && clean !== 'default' && typeof client.forNode === 'function') {
    return client.forNode(clean);
  }
  return client;
}

function makeTerminalTaskKey(nodeId: string, taskId: string): string {
  return `${nodeId || 'default'}::${taskId}`;
}

function createEmptyTerminalBucket(): TerminalNodeBucket {
  return {
    tasks: [],
    sessionTasksBySessionId: {},
    historyByTaskId: {},
    timelineEventsByTaskId: {},
    activeTaskId: null,
    viewportOwners: {},
    taskSizes: {},
    latestOffsets: {},
    detectedLocalUrls: {},
    unlockedAgentTaskIds: {},
    scrollPausedTaskIds: {},
    watchedTaskIds: {},
    searchOpenByTaskId: {},
  };
}

function snapshotTerminalBucket(state: TerminalStoreState): TerminalNodeBucket {
  return {
    tasks: state.tasks,
    sessionTasksBySessionId: state.sessionTasksBySessionId,
    historyByTaskId: state.historyByTaskId,
    timelineEventsByTaskId: state.timelineEventsByTaskId,
    activeTaskId: state.activeTaskId,
    viewportOwners: state.viewportOwners,
    taskSizes: state.taskSizes,
    latestOffsets: state.latestOffsets,
    detectedLocalUrls: state.detectedLocalUrls,
    unlockedAgentTaskIds: state.unlockedAgentTaskIds,
    scrollPausedTaskIds: state.scrollPausedTaskIds,
    watchedTaskIds: state.watchedTaskIds,
    searchOpenByTaskId: state.searchOpenByTaskId,
  };
}

/**
 * 管理工作区及会话后台任务、历史只读日志与交互式 PTY 终端的 Zustand Store。
 */
export const useTerminalStore = create<TerminalStoreState>((set, get) => ({
  activeNodeId: 'default',
  byNode: {},
  tasks: [],
  sessionTasksBySessionId: {},
  historyByTaskId: {},
  timelineEventsByTaskId: {},
  activeTaskId: null,
  drawerOpen: false,
  drawerHeight: 240,
  viewportOwners: {},
  taskSizes: {},
  latestOffsets: {},
  detectedLocalUrls: {},
  unlockedAgentTaskIds: {},
  scrollPausedTaskIds: {},
  watchedTaskIds: {},
  searchOpenByTaskId: {},

  hydrateSessionTasks: (sessionId, sessionTasks) => {
    const trimmedSessionId = sessionId.trim();
    if (!trimmedSessionId) return;
    const deduped = dedupeTaskList(sessionTasks.map((t) => normalizeBackgroundTaskSummary(t)));
    const nodeId = get().activeNodeId;
    for (const task of deduped) {
      if (isTaskStatusTerminal(task.status)) {
        clearWatch(makeTerminalTaskKey(nodeId, task.taskId));
      }
    }
    set((prev) => {
      const meta = syncTaskMetaMaps(prev, deduped);
      const watchedTaskIds = pruneTerminalWatches(prev.watchedTaskIds, deduped);
      return {
        sessionTasksBySessionId: {
          ...prev.sessionTasksBySessionId,
          [trimmedSessionId]: deduped,
        },
        ...meta,
        ...(watchedTaskIds ? { watchedTaskIds } : {}),
      };
    });
  },

  upsertSessionTask: (task) => {
    const normalized = normalizeBackgroundTaskSummary(task);
    if (!normalized.taskId) return;
    const nodeId = get().activeNodeId;
    if (isTaskStatusTerminal(normalized.status)) {
      clearWatch(makeTerminalTaskKey(nodeId, normalized.taskId));
    }
    set((prev) => {
      const meta = syncTaskMetaMaps(prev, [normalized]);
      const watchedTaskIds = pruneTerminalWatches(prev.watchedTaskIds, [normalized]);
      const isWorkspaceScoped =
        normalized.scope === 'TASK_SCOPE_WORKSPACE' || !normalized.sessionId;
      if (isWorkspaceScoped) {
        const nextTasks = upsertTaskInList(prev.tasks, normalized);
        return {
          tasks: nextTasks,
          ...meta,
          ...(watchedTaskIds ? { watchedTaskIds } : {}),
        };
      }
      const sid = normalized.sessionId;
      const prevBucket = prev.sessionTasksBySessionId[sid] ?? [];
      const nextBucket = upsertTaskInList(prevBucket, normalized);
      // 若旧版兼容 tasks 中恰好也存有同一 taskId，同步更新以免陈旧；绝不向 tasks 新插会话任务。
      const hasLegacyCopy = prev.tasks.some((item) => item.taskId === normalized.taskId);
      return {
        ...(hasLegacyCopy ? { tasks: upsertTaskInList(prev.tasks, normalized) } : {}),
        sessionTasksBySessionId: {
          ...prev.sessionTasksBySessionId,
          [sid]: nextBucket,
        },
        ...meta,
        ...(watchedTaskIds ? { watchedTaskIds } : {}),
      };
    });
  },

  refreshSessionTasks: async (sessionId) => {
    const trimmed = sessionId.trim();
    if (!trimmed) return [];
    const targetNodeId = resolveTerminalNodeId(get().activeNodeId);
    const gen = ++sessionFetchGen;
    try {
      const rawTasks = await getScopedTerminalClient(targetNodeId).listBackgroundTasks({
        sessionId: trimmed,
        includeHistorical: true,
        includeAutomations: true,
      });
      if (gen !== sessionFetchGen || get().activeNodeId !== targetNodeId) {
        return get().sessionTasksBySessionId[trimmed] ?? [];
      }
      const normalized = dedupeTaskList(rawTasks.map((t) => normalizeBackgroundTaskSummary(t)));
      get().hydrateSessionTasks(trimmed, normalized);
      return normalized;
    } catch {
      return get().sessionTasksBySessionId[trimmed] ?? [];
    }
  },

  refreshWorkspaceTasks: async (workspaceRoot) => {
    const targetNodeId = resolveTerminalNodeId(get().activeNodeId);
    const gen = ++workspaceFetchGen;
    const revision = taskListRevision;
    try {
      const rawTasks = await getScopedTerminalClient(targetNodeId).listBackgroundTasks({
        workspaceRoot,
        scope: 'TASK_SCOPE_WORKSPACE',
        includeHistorical: true,
      });
      if (gen !== workspaceFetchGen || revision !== taskListRevision || get().activeNodeId !== targetNodeId) {
        return get().tasks;
      }
      const normalized = dedupeTaskList(rawTasks.map((t) => normalizeBackgroundTaskSummary(t)));
      set((prev) => {
        const received = new Set(normalized.map((item) => item.taskId));
        const nextTasks = prev.tasks.filter(
          (item) =>
            !(
              item.scope === 'TASK_SCOPE_WORKSPACE' &&
              (!workspaceRoot || item.workspaceRoot === workspaceRoot)
            ) && !received.has(item.taskId),
        );
        nextTasks.push(...normalized);
        const meta = syncTaskMetaMaps(prev, normalized);
        const activeStillExists = hasTaskIdInState(
          nextTasks,
          prev.sessionTasksBySessionId,
          prev.activeTaskId,
        );
        return {
          tasks: nextTasks,
          activeTaskId: activeStillExists ? prev.activeTaskId : (nextTasks[0]?.taskId ?? null),
          ...meta,
        };
      });
      return normalized;
    } catch {
      return get().tasks;
    }
  },

  refreshTasks: async (req) => {
    const targetNodeId = resolveTerminalNodeId(get().activeNodeId);
    try {
      const query = req ?? { scope: 'TASK_SCOPE_UNSPECIFIED' };
      const revision = taskListRevision;
      const rawTasks = await getScopedTerminalClient(targetNodeId).listBackgroundTasks(query);
      if (revision !== taskListRevision || get().activeNodeId !== targetNodeId) return get().tasks;
      const tasks = dedupeTaskList(rawTasks.map((t) => normalizeBackgroundTaskSummary(t)));
      set((prev) => {
        const matchesQuery = (task: BackgroundTaskSummary__Output) =>
          (!query.scope || query.scope === 'TASK_SCOPE_UNSPECIFIED' || task.scope === query.scope) &&
          (!query.sessionId || task.sessionId === query.sessionId) &&
          (!query.workspaceRoot || task.workspaceRoot === query.workspaceRoot);
        const received = new Set(tasks.map(({ taskId }) => taskId));
        const nextTasks = prev.tasks.filter(
          (task) => !matchesQuery(task) && !received.has(task.taskId),
        );
        nextTasks.push(...tasks);
        const nextSessionBuckets = query.sessionId
          ? {
              ...prev.sessionTasksBySessionId,
              [query.sessionId]: tasks,
            }
          : prev.sessionTasksBySessionId;
        const meta = syncTaskMetaMaps(prev, tasks);
        const activeStillExists = hasTaskIdInState(nextTasks, nextSessionBuckets, prev.activeTaskId);
        return {
          tasks: nextTasks,
          ...(query.sessionId ? { sessionTasksBySessionId: nextSessionBuckets } : {}),
          activeTaskId: activeStillExists ? prev.activeTaskId : (nextTasks[0]?.taskId ?? null),
          ...meta,
        };
      });
      return tasks;
    } catch {
      return get().tasks;
    }
  },

  loadTaskHistory: async (taskId, opts) => {
    if (!taskId) return null;
    const existing = get().historyByTaskId[taskId];
    if (!opts?.force && (existing?.loading || existing?.loaded)) {
      return existing;
    }
    const targetNodeId = resolveTerminalNodeId(get().activeNodeId);
    const taskKey = makeTerminalTaskKey(targetNodeId, taskId);
    const client = getScopedTerminalClient(targetNodeId);
    if (typeof client.getBackgroundTaskHistory !== 'function') {
      const fallback: TaskHistoryState = {
        chunks: existing?.chunks ?? [],
        earliestAvailableOffset: existing?.earliestAvailableOffset ?? '0',
        oldestLoadedOffset: existing?.oldestLoadedOffset ?? '0',
        latestLoadedOffset: existing?.latestLoadedOffset ?? '0',
        hasMoreBefore: false,
        loading: false,
        loadingEarlier: false,
        loaded: true,
        version: (existing?.version ?? 0) + 1,
      };
      set((prev) => ({
        historyByTaskId: { ...prev.historyByTaskId, [taskId]: fallback },
      }));
      return fallback;
    }

    const generation = terminalGeneration;
    set((prev) => {
      const prevEntry = prev.historyByTaskId[taskId];
      return {
        historyByTaskId: {
          ...prev.historyByTaskId,
          [taskId]: {
            chunks: prevEntry?.chunks ?? [],
            earliestAvailableOffset: prevEntry?.earliestAvailableOffset ?? '0',
            oldestLoadedOffset: prevEntry?.oldestLoadedOffset ?? '0',
            latestLoadedOffset: prevEntry?.latestLoadedOffset ?? '0',
            hasMoreBefore: prevEntry?.hasMoreBefore ?? false,
            loading: true,
            loadingEarlier: false,
            loaded: prevEntry?.loaded ?? false,
            version: prevEntry?.version ?? 0,
          },
        },
      };
    });

    try {
      const res = await client.getBackgroundTaskHistory({
        taskId,
        tailBytes: opts?.tailBytes ?? DEFAULT_HISTORY_CHUNK_BYTES,
        eventLimit: DEFAULT_HISTORY_EVENT_LIMIT,
      });
      if (generation !== terminalGeneration) return null;
      if (res.task) {
        get().upsertSessionTask(res.task);
      }

      const rawData = res.logChunk instanceof Uint8Array ? res.logChunk : new Uint8Array(0);
      const chunks: TaskHistoryChunk[] =
        rawData.byteLength > 0
          ? [{ startOffset: res.startOffset, endOffset: res.endOffset, data: rawData }]
          : [];
      const incomingEvents = Array.isArray(res.events)
        ? res.events.map((ev) => normalizeTaskTimelineEvent(ev))
        : [];

      const endOffsetBig = parseOffsetBigInt(res.endOffset);
      const prevOutputOffset = outputOffsets.get(taskKey) ?? 0n;
      if (endOffsetBig > prevOutputOffset) {
        outputOffsets.set(taskKey, endOffsetBig);
      }

      let committed: TaskHistoryState | null = null;
      set((prev) => {
        const prevEntry = prev.historyByTaskId[taskId];
        const nextEntry: TaskHistoryState = {
          chunks,
          earliestAvailableOffset: res.earliestAvailableOffset,
          oldestLoadedOffset: res.startOffset,
          latestLoadedOffset: res.endOffset,
          hasMoreBefore:
            Boolean(res.hasMoreBefore) &&
            parseOffsetBigInt(res.startOffset) > parseOffsetBigInt(res.earliestAvailableOffset),
          loading: false,
          loadingEarlier: false,
          loaded: true,
          version: (prevEntry?.version ?? 0) + 1,
        };
        committed = nextEntry;
        const prevLatestBig = parseOffsetBigInt(prev.latestOffsets[taskId]);
        const nextLatestOffset =
          endOffsetBig > prevLatestBig ? res.endOffset : (prev.latestOffsets[taskId] ?? res.endOffset);
        return {
          historyByTaskId: {
            ...prev.historyByTaskId,
            [taskId]: nextEntry,
          },
          timelineEventsByTaskId: {
            ...prev.timelineEventsByTaskId,
            [taskId]: mergeTimelineEvents(prev.timelineEventsByTaskId[taskId] ?? [], incomingEvents),
          },
          latestOffsets: {
            ...prev.latestOffsets,
            [taskId]: nextLatestOffset,
          },
        };
      });
      return committed;
    } catch (err) {
      if (generation !== terminalGeneration) return null;
      if (isUnimplementedError(err)) {
        let fallbackEntry: TaskHistoryState | null = null;
        set((prev) => {
          const prevEntry = prev.historyByTaskId[taskId];
          fallbackEntry = {
            chunks: prevEntry?.chunks ?? [],
            earliestAvailableOffset: prevEntry?.earliestAvailableOffset ?? '0',
            oldestLoadedOffset: prevEntry?.oldestLoadedOffset ?? '0',
            latestLoadedOffset: prevEntry?.latestLoadedOffset ?? '0',
            hasMoreBefore: false,
            loading: false,
            loadingEarlier: false,
            loaded: true,
            version: (prevEntry?.version ?? 0) + 1,
          };
          return {
            historyByTaskId: {
              ...prev.historyByTaskId,
              [taskId]: fallbackEntry,
            },
          };
        });
        return fallbackEntry;
      }
      const message = err instanceof Error ? err.message : String(err);
      let erroredEntry: TaskHistoryState | null = null;
      set((prev) => {
        const prevEntry = prev.historyByTaskId[taskId];
        erroredEntry = {
          chunks: prevEntry?.chunks ?? [],
          earliestAvailableOffset: prevEntry?.earliestAvailableOffset ?? '0',
          oldestLoadedOffset: prevEntry?.oldestLoadedOffset ?? '0',
          latestLoadedOffset: prevEntry?.latestLoadedOffset ?? '0',
          hasMoreBefore: prevEntry?.hasMoreBefore ?? false,
          loading: false,
          loadingEarlier: false,
          loaded: prevEntry?.loaded ?? false,
          version: prevEntry?.version ?? 0,
          error: message,
        };
        return {
          historyByTaskId: {
            ...prev.historyByTaskId,
            [taskId]: erroredEntry,
          },
        };
      });
      return erroredEntry;
    }
  },

  loadEarlierHistory: async (taskId, chunkBytes = DEFAULT_HISTORY_CHUNK_BYTES) => {
    if (!taskId) return null;
    const current = get().historyByTaskId[taskId];
    if (!current || !current.loaded || current.loading || current.loadingEarlier) {
      return current ?? null;
    }
    const oldestBig = parseOffsetBigInt(current.oldestLoadedOffset);
    const earliestBig = parseOffsetBigInt(current.earliestAvailableOffset);
    if (!current.hasMoreBefore || oldestBig <= earliestBig) {
      if (current.hasMoreBefore) {
        set((prev) => {
          const entry = prev.historyByTaskId[taskId];
          if (!entry) return prev;
          return {
            historyByTaskId: {
              ...prev.historyByTaskId,
              [taskId]: { ...entry, hasMoreBefore: false },
            },
          };
        });
      }
      return get().historyByTaskId[taskId] ?? null;
    }

    const targetNodeId = resolveTerminalNodeId(get().activeNodeId);
    const client = getScopedTerminalClient(targetNodeId);
    if (typeof client.getBackgroundTaskHistory !== 'function') {
      return current;
    }

    const generation = terminalGeneration;
    const beforeOffset = current.oldestLoadedOffset;
    set((prev) => {
      const entry = prev.historyByTaskId[taskId];
      if (!entry) return prev;
      return {
        historyByTaskId: {
          ...prev.historyByTaskId,
          [taskId]: { ...entry, loadingEarlier: true, error: undefined },
        },
      };
    });

    try {
      const res = await client.getBackgroundTaskHistory({
        taskId,
        beforeOffset,
        tailBytes: chunkBytes,
        eventLimit: 0,
      });
      if (generation !== terminalGeneration) return null;

      let updated: TaskHistoryState | null = null;
      set((prev) => {
        const entry = prev.historyByTaskId[taskId];
        if (!entry) return prev;
        const rawData = res.logChunk instanceof Uint8Array ? res.logChunk : new Uint8Array(0);
        const nextChunks =
          rawData.byteLength > 0
            ? prependHistoryChunk(entry.chunks, {
                startOffset: res.startOffset,
                endOffset: res.endOffset,
                data: rawData,
              })
            : entry.chunks;
        const resStartBig = parseOffsetBigInt(res.startOffset);
        const entryOldestBig = parseOffsetBigInt(entry.oldestLoadedOffset);
        const nextOldestBig = resStartBig < entryOldestBig ? resStartBig : entryOldestBig;
        const nextOldestOffset = nextOldestBig.toString();
        const nextEarliestOffset = res.earliestAvailableOffset || entry.earliestAvailableOffset;
        const madeProgress = nextOldestBig < entryOldestBig || rawData.byteLength > 0;
        const nextHasMore =
          Boolean(res.hasMoreBefore) &&
          madeProgress &&
          nextOldestBig > parseOffsetBigInt(nextEarliestOffset);

        const nextEntry: TaskHistoryState = {
          ...entry,
          chunks: nextChunks,
          earliestAvailableOffset: nextEarliestOffset,
          oldestLoadedOffset: nextOldestOffset,
          hasMoreBefore: nextHasMore,
          loadingEarlier: false,
          version: entry.version + 1,
          error: undefined,
        };
        updated = nextEntry;
        return {
          historyByTaskId: {
            ...prev.historyByTaskId,
            [taskId]: nextEntry,
          },
        };
      });
      return updated;
    } catch (err) {
      if (generation !== terminalGeneration) return null;
      const message = err instanceof Error ? err.message : String(err);
      let errored: TaskHistoryState | null = null;
      set((prev) => {
        const entry = prev.historyByTaskId[taskId];
        if (!entry) return prev;
        errored = { ...entry, loadingEarlier: false, error: message };
        return {
          historyByTaskId: {
            ...prev.historyByTaskId,
            [taskId]: errored,
          },
        };
      });
      return errored;
    }
  },

  deleteTaskHistory: async (taskId) => {
    const targetNodeId = resolveTerminalNodeId(get().activeNodeId);
    const taskKey = makeTerminalTaskKey(targetNodeId, taskId);
    clearWatch(taskKey);
    const client = getScopedTerminalClient(targetNodeId);
    if (typeof client.deleteBackgroundTaskHistory !== 'function') {
      throw new Error('UNIMPLEMENTED: BackgroundService.DeleteBackgroundTaskHistory');
    }
    const res = await client.deleteBackgroundTaskHistory(taskId);
    outputOffsets.delete(taskKey);
    outputBuffers.delete(taskKey);

    set((prev) => {
      const deletedTask = findTaskAcrossBuckets(prev, taskId);
      const nextTasks = prev.tasks.filter((task) => task.taskId !== taskId);
      const nextSessionBuckets: Record<string, BackgroundTaskSummary__Output[]> = {};
      for (const [sid, list] of Object.entries(prev.sessionTasksBySessionId)) {
        const filtered = list.filter((task) => task.taskId !== taskId);
        nextSessionBuckets[sid] = filtered;
      }

      const nextHistory = { ...prev.historyByTaskId };
      delete nextHistory[taskId];
      const nextTimeline = { ...prev.timelineEventsByTaskId };
      delete nextTimeline[taskId];
      const nextWatched = { ...prev.watchedTaskIds };
      delete nextWatched[taskId];
      const nextOffsets = { ...prev.latestOffsets };
      delete nextOffsets[taskId];
      const nextOwners = { ...prev.viewportOwners };
      delete nextOwners[taskId];
      const nextSizes = { ...prev.taskSizes };
      delete nextSizes[taskId];
      const nextUrls = { ...prev.detectedLocalUrls };
      delete nextUrls[taskId];
      const nextUnlocked = { ...prev.unlockedAgentTaskIds };
      delete nextUnlocked[taskId];
      const nextPaused = { ...prev.scrollPausedTaskIds };
      delete nextPaused[taskId];
      const nextSearch = { ...prev.searchOpenByTaskId };
      delete nextSearch[taskId];

      let nextActiveTaskId = prev.activeTaskId;
      if (prev.activeTaskId === taskId) {
        const preferredBucket =
          deletedTask?.sessionId && nextSessionBuckets[deletedTask.sessionId]?.length
            ? nextSessionBuckets[deletedTask.sessionId]
            : null;
        if (preferredBucket && preferredBucket.length > 0) {
          nextActiveTaskId = preferredBucket[0].taskId;
        } else if (nextTasks.length > 0) {
          nextActiveTaskId = nextTasks[0].taskId;
        } else {
          const fallbackTask = Object.values(nextSessionBuckets).find((list) => list.length > 0)?.[0];
          nextActiveTaskId = fallbackTask?.taskId ?? null;
        }
      }

      return {
        tasks: nextTasks,
        sessionTasksBySessionId: nextSessionBuckets,
        historyByTaskId: nextHistory,
        timelineEventsByTaskId: nextTimeline,
        watchedTaskIds: nextWatched,
        latestOffsets: nextOffsets,
        viewportOwners: nextOwners,
        taskSizes: nextSizes,
        detectedLocalUrls: nextUrls,
        unlockedAgentTaskIds: nextUnlocked,
        scrollPausedTaskIds: nextPaused,
        searchOpenByTaskId: nextSearch,
        activeTaskId: nextActiveTaskId,
      };
    });

    return res;
  },

  setActiveTask: (activeTaskId) => {
    set({ activeTaskId });
  },

  setDrawerOpen: (drawerOpen) => {
    set({ drawerOpen });
    void getVerdorClient()
      .updatePreferences({ terminalOpen: drawerOpen })
      .catch(() => {});
  },

  setDrawerHeight: (height) => {
    const clamped = Math.max(MIN_DRAWER_HEIGHT, Math.min(MAX_DRAWER_HEIGHT, Math.round(height)));
    set({ drawerHeight: clamped });
    void getVerdorClient()
      .updatePreferences({ terminalHeight: clamped })
      .catch(() => {});
  },

  createUserTerminal: async (req) => {
    const targetNodeId = resolveTerminalNodeId(get().activeNodeId);
    const client = getScopedTerminalClient(targetNodeId);
    const generation = terminalGeneration;
    const rawTask = await client.createUserTerminal({
      ...req,
      title: req.title ?? `Shell · ${extractProjectName(req.workspaceRoot)}`,
    });
    const task = normalizeBackgroundTaskSummary(rawTask);
    if (terminalGeneration !== generation || get().activeNodeId !== targetNodeId) return task;
    useWorkspaceStore.getState().rememberCanonicalRoot(req.workspaceRoot, task.workspaceRoot);
    taskListRevision++;
    set((prev) => ({
      tasks: prev.tasks.some(({ taskId }) => taskId === task.taskId) ? prev.tasks : [...prev.tasks, task],
      activeTaskId: task.taskId,
      drawerOpen: true,
    }));
    return task;
  },

  writeInput: (taskId, data) =>
    getScopedTerminalClient(resolveTerminalNodeId(get().activeNodeId)).writePtyInput(taskId, data),

  resizeTask: (taskId, cols, rows) =>
    getScopedTerminalClient(resolveTerminalNodeId(get().activeNodeId)).resizePty(taskId, cols, rows),

  claimViewport: async (taskId, cols, rows) => {
    const targetNodeId = resolveTerminalNodeId(get().activeNodeId);
    const response = await getScopedTerminalClient(targetNodeId).claimViewport(taskId, cols, rows);
    const task = response.task ? normalizeBackgroundTaskSummary(response.task) : null;
    if (response.ok && task && get().activeNodeId === targetNodeId) {
      set((prev) => ({
        tasks: prev.tasks.map((current) => (current.taskId === taskId ? task : current)),
        sessionTasksBySessionId: mapTaskInSessionBuckets(prev.sessionTasksBySessionId, taskId, () => task),
        viewportOwners: { ...prev.viewportOwners, [taskId]: task.viewportOwnerClientId },
        taskSizes: { ...prev.taskSizes, [taskId]: { cols: task.cols, rows: task.rows } },
      }));
    }
    return response;
  },

  killTask: async (taskId, force = false) => {
    const targetNodeId = resolveTerminalNodeId(get().activeNodeId);
    const target = findTaskAcrossBuckets(get(), taskId);
    const res = await getScopedTerminalClient(targetNodeId).killBackgroundTask(taskId, force);
    if (res.task && get().activeNodeId === targetNodeId) {
      get().upsertSessionTask(res.task);
    }
    if (get().activeNodeId !== targetNodeId) return res;
    if (target?.scope === 'TASK_SCOPE_SESSION' && target.sessionId) {
      await get().refreshSessionTasks(target.sessionId);
    } else if (target?.scope === 'TASK_SCOPE_WORKSPACE' && target.workspaceRoot) {
      await get().refreshWorkspaceTasks(target.workspaceRoot);
    } else {
      await get().refreshTasks();
    }
    return res;
  },

  recordLocalUrl: (taskId, url) => {
    if (get().detectedLocalUrls[taskId] === url) return;
    set((prev) => ({ detectedLocalUrls: { ...prev.detectedLocalUrls, [taskId]: url } }));
  },

  applyBackgroundFrame: (frame) => {
    const { taskId } = frame;
    const targetNodeId = (frame.nodeId ?? '').trim() || get().activeNodeId || 'default';
    const taskKey = makeTerminalTaskKey(targetNodeId, taskId);
    const watch = watches.get(taskKey);
    if (watch) watch.lastActivity = Date.now();
    const stateNow = get();
    const isActiveTarget =
      targetNodeId === stateNow.activeNodeId ||
      stateNow.activeNodeId === 'default' ||
      !frame.nodeId;
    if (frame.event === 'ptyOutput' && frame.ptyOutput?.data) {
      const checkpoint = isActiveTarget
        ? stateNow.latestOffsets[taskId]
        : stateNow.byNode[targetNodeId]?.latestOffsets[taskId];
      ptyOutputSink(taskKey, frame.offset, frame.ptyOutput.data, checkpoint);
      return;
    }

    if (!isActiveTarget) {
      const bgBucket = stateNow.byNode[targetNodeId];
      if (!bgBucket) return;
      if (frame.event === 'taskTimelineEvent' && frame.taskTimelineEvent) {
        const normalizedEvent = normalizeTaskTimelineEvent(frame.taskTimelineEvent);
        set((prev) => {
          const b = prev.byNode[targetNodeId];
          if (!b) return prev;
          return {
            byNode: {
              ...prev.byNode,
              [targetNodeId]: {
                ...b,
                timelineEventsByTaskId: {
                  ...b.timelineEventsByTaskId,
                  [taskId]: mergeTimelineEvents(b.timelineEventsByTaskId[taskId] ?? [], [
                    normalizedEvent,
                  ]),
                },
              },
            },
          };
        });
      }
      return;
    }

    if (frame.event === 'taskTimelineEvent' && frame.taskTimelineEvent) {
      const normalizedEvent = normalizeTaskTimelineEvent(frame.taskTimelineEvent);
      set((prev) => {
        const merged = mergeTimelineEvents(prev.timelineEventsByTaskId[taskId] ?? [], [
          normalizedEvent,
        ]);
        const nextOffset =
          frame.offset && parseOffsetBigInt(frame.offset) > parseOffsetBigInt(prev.latestOffsets[taskId])
            ? frame.offset
            : prev.latestOffsets[taskId];
        return {
          timelineEventsByTaskId: {
            ...prev.timelineEventsByTaskId,
            [taskId]: merged,
          },
          ...(nextOffset ? { latestOffsets: { ...prev.latestOffsets, [taskId]: nextOffset } } : {}),
        };
      });
      return;
    }

    const owner = frame.event === 'viewportOwnerChanged' ? frame.viewportOwnerChanged : undefined;
    const size = frame.event === 'ptyResized' ? frame.ptyResized : owner;
    const state = frame.event === 'taskStateChanged' ? frame.taskStateChanged : undefined;
    if (!owner && !size && !state) {
      if (frame.event === 'heartbeat') {
        const offset = outputOffsets.get(taskKey)?.toString();
        if (offset && offset !== get().latestOffsets[taskId]) {
          set((prev) => ({ latestOffsets: { ...prev.latestOffsets, [taskId]: offset } }));
        }
      }
      return;
    }

    const missing = state ? /\bNOT_FOUND\b|\btask.+not found\b/i.test(state.message) : false;
    const existingTask = findTaskAcrossBuckets(get(), taskId);
    const alreadyTerminal = Boolean(existingTask && isTaskStatusTerminal(existingTask.status));

    if (missing && alreadyTerminal) {
      clearWatch(taskKey);
      set((prev) => {
        if (!prev.watchedTaskIds[taskId]) return prev;
        const watchedTaskIds = { ...prev.watchedTaskIds };
        delete watchedTaskIds[taskId];
        return { watchedTaskIds };
      });
      return;
    }

    const status = missing ? 'TASK_STATUS_FAILED' : state?.status;
    const ended = Boolean(status && isTaskStatusTerminal(status));
    if (ended) clearWatch(taskKey);

    set((prev) => {
      const actualSize =
        size && size.cols > 0 && size.rows > 0 ? { cols: size.cols, rows: size.rows } : undefined;
      const watchedTaskIds = { ...prev.watchedTaskIds };
      if (ended) delete watchedTaskIds[taskId];
      const offset = outputOffsets.get(taskKey)?.toString() ?? prev.latestOffsets[taskId];

      const patchTask = (task: BackgroundTaskSummary__Output): BackgroundTaskSummary__Output => {
        if (missing && isTaskStatusTerminal(task.status)) {
          return task;
        }
        const shouldApplyStatus = Boolean(state && status && status !== 'TASK_STATUS_UNSPECIFIED');
        const nextExitCode = missing ? -1 : state?.exitCode;
        const nextHasExitCode = shouldApplyStatus
          ? status === 'TASK_STATUS_EXITED' || task.hasExitCode
          : task.hasExitCode;
        const nextCapabilities: TaskCapabilities__Output | null =
          shouldApplyStatus && ended
            ? {
                canWriteInput: false,
                canResizeViewport: false,
                canStopDirectly: false,
                canRequestAgentStop: false,
              }
            : task.capabilities;
        return {
          ...task,
          ...actualSize,
          ...(owner ? { viewportOwnerClientId: owner.ownerClientId } : {}),
          ...(shouldApplyStatus
            ? {
                status: status!,
                exitCode: nextExitCode ?? task.exitCode,
                hasExitCode: nextHasExitCode,
                capabilities: nextCapabilities,
              }
            : {}),
        };
      };

      return {
        latestOffsets: offset ? { ...prev.latestOffsets, [taskId]: offset } : prev.latestOffsets,
        watchedTaskIds: ended ? watchedTaskIds : prev.watchedTaskIds,
        viewportOwners: owner
          ? { ...prev.viewportOwners, [taskId]: owner.ownerClientId }
          : prev.viewportOwners,
        taskSizes: actualSize ? { ...prev.taskSizes, [taskId]: actualSize } : prev.taskSizes,
        tasks: prev.tasks.map((task) => (task.taskId === taskId ? patchTask(task) : task)),
        sessionTasksBySessionId: mapTaskInSessionBuckets(
          prev.sessionTasksBySessionId,
          taskId,
          patchTask,
        ),
      };
    });
  },

  handleBackgroundStreamError: (taskId, error, nodeId) => {
    const trimmed = taskId.trim();
    if (!trimmed) return;
    const targetNodeId = (nodeId ?? '').trim() || get().activeNodeId || 'default';
    const taskKey = makeTerminalTaskKey(targetNodeId, trimmed);
    clearWatch(taskKey);
    const afterOffset =
      outputOffsets.get(taskKey)?.toString() ?? get().latestOffsets[trimmed] ?? '0';
    if (isMissingTask(error)) {
      get().applyBackgroundFrame({
        nodeId: targetNodeId,
        taskId: trimmed,
        offset: afterOffset,
        timestampUnixMs: String(Date.now()),
        event: 'taskStateChanged',
        taskStateChanged: {
          status: 'TASK_STATUS_FAILED',
          exitCode: -1,
          message: 'NOT_FOUND',
        },
      });
      return;
    }
    if (targetNodeId === get().activeNodeId || !nodeId) {
      set((prev) => {
        if (!prev.watchedTaskIds[trimmed]) return prev;
        const watchedTaskIds = { ...prev.watchedTaskIds };
        delete watchedTaskIds[trimmed];
        return { watchedTaskIds };
      });
    }
  },

  ensureWatchTask: async (taskId, nodeId) => {
    const targetNodeId = (nodeId ?? '').trim() || resolveTerminalNodeId(get().activeNodeId);
    const taskKey = makeTerminalTaskKey(targetNodeId, taskId);
    if (!taskId || watches.has(taskKey)) return;
    const existingTask = findTaskAcrossBuckets(get(), taskId);
    if (
      existingTask &&
      (isTaskStatusTerminal(existingTask.status) ||
        inferTaskLogFormat(existingTask) === 'TASK_LOG_FORMAT_STRUCTURED_TIMELINE')
    ) {
      return;
    }

    const afterOffset = outputOffsets.get(taskKey)?.toString() ?? get().latestOffsets[taskId] ?? '0';
    const watch: BackgroundWatch = { phase: 'subscribing', lastActivity: Date.now(), nodeId: targetNodeId, taskId };
    watches.set(taskKey, watch);
    watch.attachTimer = setTimeout(() => {
      if (watches.get(taskKey) !== watch || watch.phase !== 'subscribing') return;
      clearWatch(taskKey);
      if (get().activeNodeId === targetNodeId) {
        set((prev) => {
          if (!prev.watchedTaskIds[taskId]) return prev;
          const next = { ...prev.watchedTaskIds };
          delete next[taskId];
          return { watchedTaskIds: next };
        });
      }
    }, WATCH_ATTACH_TIMEOUT_MS);
    set((prev) => ({
      latestOffsets: { ...prev.latestOffsets, [taskId]: afterOffset },
    }));
    const lockedClient = getScopedTerminalClient(targetNodeId);
    try {
      const result = await lockedClient.watchBackground(taskId, afterOffset);
      if (result?.watching === false) throw new Error('未能附着终端');
      if (watches.get(taskKey) !== watch) return;
      clearTimeout(watch.attachTimer);
      watch.attachTimer = undefined;
      watch.phase = 'connected';
      watch.lastActivity = Date.now();
      if (get().activeNodeId === targetNodeId) {
        set((prev) => ({
          watchedTaskIds: { ...prev.watchedTaskIds, [taskId]: true },
        }));
      }
      watch.timer = setInterval(() => {
        if (Date.now() - watch.lastActivity < 60_000) return;
        clearWatch(taskKey);
        void get().ensureWatchTask(taskId, targetNodeId);
      }, 15_000);
    } catch (error) {
      if (watches.get(taskKey) !== watch) return;
      clearWatch(taskKey);
      if (isMissingTask(error)) {
        get().applyBackgroundFrame({
          nodeId: targetNodeId,
          taskId,
          offset: afterOffset,
          timestampUnixMs: String(Date.now()),
          event: 'taskStateChanged',
          taskStateChanged: { status: 'TASK_STATUS_FAILED', exitCode: -1, message: 'NOT_FOUND' },
        });
      } else if (get().activeNodeId === targetNodeId) {
        set((prev) => {
          const next = { ...prev.watchedTaskIds };
          delete next[taskId];
          return { watchedTaskIds: next };
        });
      }
    }
  },

  releaseWatchTask: async (taskId, nodeId) => {
    const targetNodeId = (nodeId ?? '').trim() || resolveTerminalNodeId(get().activeNodeId);
    const taskKey = makeTerminalTaskKey(targetNodeId, taskId);
    if (!taskId || !watches.has(taskKey)) return;
    clearWatch(taskKey);
    if (get().activeNodeId === targetNodeId) {
      set((prev) => {
        const next = { ...prev.watchedTaskIds };
        delete next[taskId];
        const offset = outputOffsets.get(taskKey)?.toString();
        return {
          watchedTaskIds: next,
          latestOffsets: offset ? { ...prev.latestOffsets, [taskId]: offset } : prev.latestOffsets,
        };
      });
    }
    const unwatch = getScopedTerminalClient(targetNodeId).unwatchBackground;
    if (typeof unwatch === 'function') {
      await unwatch(taskId).catch(() => {});
    }
  },

  subscribeTaskOutput: (taskId, listener, replay = true) => {
    const taskKey = makeTerminalTaskKey(get().activeNodeId || 'default', taskId);
    const bucket = ptyOutputListeners.get(taskKey) ?? new Set<PtyOutputListener>();
    ptyOutputListeners.set(taskKey, bucket);
    bucket.add(listener);
    if (replay) {
      for (const frame of outputBuffers.get(taskKey)?.frames ?? []) listener(frame.data, frame.offset);
    }
    return () => {
      if (ptyOutputListeners.get(taskKey) !== bucket) return;
      bucket.delete(listener);
      if (!bucket.size) ptyOutputListeners.delete(taskKey);
    };
  },

  setAgentInputUnlocked: (taskId, unlocked) => {
    set((prev) => ({
      unlockedAgentTaskIds: { ...prev.unlockedAgentTaskIds, [taskId]: unlocked },
    }));
  },

  toggleScrollPaused: (taskId) => {
    set((prev) => ({
      scrollPausedTaskIds: {
        ...prev.scrollPausedTaskIds,
        [taskId]: !prev.scrollPausedTaskIds[taskId],
      },
    }));
  },

  setSearchOpen: (taskId, open) => {
    set((prev) => ({
      searchOpenByTaskId: { ...prev.searchOpenByTaskId, [taskId]: open },
    }));
  },

  projectNode: (nodeId) => {
    const nextNode = nodeId.trim() || 'default';
    set((prev) => {
      if (prev.activeNodeId === nextNode) return prev;
      const savedPrev = snapshotTerminalBucket(prev);
      const nextByNode = {
        ...prev.byNode,
        [prev.activeNodeId]: savedPrev,
      };
      const targetBucket = nextByNode[nextNode] ?? createEmptyTerminalBucket();
      return {
        activeNodeId: nextNode,
        byNode: nextByNode,
        ...targetBucket,
      };
    });
  },

  resetNode: (nodeId) => {
    const clean = nodeId.trim();
    if (!clean) return;
    const prefix = `${clean}::`;
    for (const [key, watch] of [...watches.entries()]) {
      if (key.startsWith(prefix)) {
        void get().releaseWatchTask(watch.taskId, clean);
      }
    }
    for (const key of [...outputOffsets.keys()]) {
      if (key.startsWith(prefix)) outputOffsets.delete(key);
    }
    for (const key of [...outputBuffers.keys()]) {
      if (key.startsWith(prefix)) outputBuffers.delete(key);
    }
    for (const key of [...ptyOutputListeners.keys()]) {
      if (key.startsWith(prefix)) ptyOutputListeners.delete(key);
    }
    set((prev) => {
      const nextByNode = { ...prev.byNode };
      delete nextByNode[clean];
      if (prev.activeNodeId === clean) {
        return {
          byNode: nextByNode,
          ...createEmptyTerminalBucket(),
        };
      }
      return { byNode: nextByNode };
    });
  },

  reset: () => {
    terminalGeneration++;
    taskListRevision++;
    sessionFetchGen++;
    workspaceFetchGen++;
    for (const watch of [...watches.values()]) {
      void get().releaseWatchTask(watch.taskId, watch.nodeId);
    }
    outputOffsets.clear();
    outputBuffers.clear();
    ptyOutputListeners.clear();
    set({
      activeNodeId: 'default',
      byNode: {},
      ...createEmptyTerminalBucket(),
    });
  },
}));

// ==============================
// 私有布局限幅常量、分桶辅助与输出回调注册表
// ==============================

interface BackgroundWatch {
  phase: 'subscribing' | 'connected';
  lastActivity: number;
  nodeId: string;
  taskId: string;
  attachTimer?: ReturnType<typeof setTimeout>;
  timer?: ReturnType<typeof setInterval>;
}

const WATCH_ATTACH_TIMEOUT_MS = 15_000;
const DEFAULT_HISTORY_CHUNK_BYTES = 256 * 1024;
const DEFAULT_HISTORY_EVENT_LIMIT = 200;

interface BufferedOutput {
  bytes: number;
  frames: Array<{ data: Uint8Array; offset: number }>;
}

const OUTPUT_BUFFER_BYTES = 256 * 1024;
const OUTPUT_BUFFER_TASKS = 64;
const OUTPUT_BUFFER_FRAMES = 256;
const outputBuffers = new Map<string, BufferedOutput>();
const outputOffsets = new Map<string, bigint>();
const watches = new Map<string, BackgroundWatch>();
let taskListRevision = 0;
let terminalGeneration = 0;
let sessionFetchGen = 0;
let workspaceFetchGen = 0;

function parseOffsetBigInt(value: string | number | undefined | null): bigint {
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

function dedupeTaskList(
  tasks: readonly BackgroundTaskSummary__Output[],
): BackgroundTaskSummary__Output[] {
  const byId = new Map<string, BackgroundTaskSummary__Output>();
  for (const task of tasks) {
    if (!task.taskId) continue;
    const prev = byId.get(task.taskId);
    if (!prev || parseOffsetBigInt(task.updatedUnixMs) >= parseOffsetBigInt(prev.updatedUnixMs)) {
      byId.set(task.taskId, task);
    }
  }
  return Array.from(byId.values());
}

function upsertTaskInList(
  list: readonly BackgroundTaskSummary__Output[],
  task: BackgroundTaskSummary__Output,
): BackgroundTaskSummary__Output[] {
  const idx = list.findIndex((item) => item.taskId === task.taskId);
  if (idx < 0) return [...list, task];
  const next = list.slice();
  next[idx] = task;
  return next;
}

function syncTaskMetaMaps(
  prev: Pick<TerminalStoreState, 'viewportOwners' | 'taskSizes' | 'detectedLocalUrls'>,
  incoming: readonly BackgroundTaskSummary__Output[],
): Pick<TerminalStoreState, 'viewportOwners' | 'taskSizes' | 'detectedLocalUrls'> {
  const viewportOwners = { ...prev.viewportOwners };
  const taskSizes = { ...prev.taskSizes };
  const detectedLocalUrls = { ...prev.detectedLocalUrls };
  for (const task of incoming) {
    viewportOwners[task.taskId] = task.viewportOwnerClientId;
    if (task.cols > 0 && task.rows > 0) {
      taskSizes[task.taskId] = { cols: task.cols, rows: task.rows };
    }
    if (task.detectedLocalUrl) {
      detectedLocalUrls[task.taskId] = task.detectedLocalUrl;
    }
  }
  return { viewportOwners, taskSizes, detectedLocalUrls };
}

function pruneTerminalWatches(
  watchedTaskIds: Record<string, boolean>,
  tasks: readonly BackgroundTaskSummary__Output[],
): Record<string, boolean> | null {
  let next: Record<string, boolean> | null = null;
  for (const task of tasks) {
    if (isTaskStatusTerminal(task.status) && watchedTaskIds[task.taskId]) {
      next ??= { ...watchedTaskIds };
      delete next[task.taskId];
    }
  }
  return next;
}

function hasTaskIdInState(
  tasks: readonly BackgroundTaskSummary__Output[],
  sessionBuckets: Record<string, BackgroundTaskSummary__Output[]>,
  taskId: string | null,
): boolean {
  if (!taskId) return false;
  if (tasks.some((item) => item.taskId === taskId)) return true;
  for (const list of Object.values(sessionBuckets)) {
    if (list.some((item) => item.taskId === taskId)) return true;
  }
  return false;
}

function findTaskAcrossBuckets(
  state: Pick<TerminalStoreState, 'tasks' | 'sessionTasksBySessionId'>,
  taskId: string,
): BackgroundTaskSummary__Output | undefined {
  let found: BackgroundTaskSummary__Output | undefined;
  for (const task of state.tasks) {
    if (task.taskId === taskId) {
      found = task;
      break;
    }
  }
  for (const list of Object.values(state.sessionTasksBySessionId)) {
    for (const task of list) {
      if (task.taskId !== taskId) continue;
      if (
        !found ||
        parseOffsetBigInt(task.updatedUnixMs) >= parseOffsetBigInt(found.updatedUnixMs)
      ) {
        found = task;
      }
    }
  }
  return found;
}

function mapTaskInSessionBuckets(
  buckets: Record<string, BackgroundTaskSummary__Output[]>,
  taskId: string,
  mapper: (task: BackgroundTaskSummary__Output) => BackgroundTaskSummary__Output,
): Record<string, BackgroundTaskSummary__Output[]> {
  let changed = false;
  const next: Record<string, BackgroundTaskSummary__Output[]> = {};
  for (const [sid, list] of Object.entries(buckets)) {
    let listChanged = false;
    const mapped = list.map((task) => {
      if (task.taskId !== taskId) return task;
      const updated = mapper(task);
      if (updated !== task) listChanged = true;
      return updated;
    });
    if (listChanged) {
      changed = true;
      next[sid] = mapped;
    } else {
      next[sid] = list;
    }
  }
  return changed ? next : buckets;
}

function prependHistoryChunk(
  existingChunks: readonly TaskHistoryChunk[],
  incoming: TaskHistoryChunk,
): TaskHistoryChunk[] {
  if (incoming.data.byteLength === 0) return existingChunks.slice();
  if (existingChunks.length === 0) return [incoming];

  const earliestStart = parseOffsetBigInt(existingChunks[0].startOffset);
  const inStart = parseOffsetBigInt(incoming.startOffset);
  const inEnd = parseOffsetBigInt(incoming.endOffset);
  if (inStart >= earliestStart) {
    return existingChunks.slice();
  }
  if (inEnd > earliestStart) {
    const keepLen = Number(earliestStart - inStart);
    if (keepLen <= 0) return existingChunks.slice();
    const trimmedData = incoming.data.subarray(0, Math.min(incoming.data.byteLength, keepLen));
    if (trimmedData.byteLength === 0) return existingChunks.slice();
    return [
      {
        startOffset: incoming.startOffset,
        endOffset: earliestStart.toString(),
        data: trimmedData,
      },
      ...existingChunks,
    ];
  }
  return [incoming, ...existingChunks];
}

function timelineEventDedupKey(ev: TaskTimelineEvent__Output): string {
  return ev.eventId ? `id:${ev.eventId}` : `sig:${ev.kind}:${ev.timestampUnixMs}:${ev.summary}`;
}

function mergeTimelineEvents(
  existing: readonly TaskTimelineEvent__Output[],
  incoming: readonly TaskTimelineEvent__Output[],
): TaskTimelineEvent__Output[] {
  if (incoming.length === 0) return existing.slice();
  const byKey = new Map<string, { event: TaskTimelineEvent__Output; order: number }>();
  let order = 0;
  for (const ev of existing) {
    byKey.set(timelineEventDedupKey(ev), { event: ev, order: order++ });
  }
  for (const ev of incoming) {
    const key = timelineEventDedupKey(ev);
    const prev = byKey.get(key);
    byKey.set(key, { event: ev, order: prev ? prev.order : order++ });
  }
  return Array.from(byKey.values())
    .sort((a, b) => {
      const diff =
        parseOffsetBigInt(a.event.timestampUnixMs) - parseOffsetBigInt(b.event.timestampUnixMs);
      if (diff !== 0n) return diff < 0n ? -1 : 1;
      return a.order - b.order;
    })
    .map((entry) => entry.event);
}

function clearWatch(taskId: string): void {
  const existing = watches.get(taskId);
  if (existing) {
    clearTimeout(existing.attachTimer);
    clearInterval(existing.timer);
  }
  watches.delete(taskId);
}

function isMissingTask(error: unknown): boolean {
  if (
    typeof error === 'object' &&
    error &&
    'code' in error &&
    (error.code === 'NOT_FOUND' || error.code === 5)
  ) {
    return true;
  }
  return /\bNOT_FOUND\b|\btask.+not found\b/i.test(
    error instanceof Error ? error.message : String(error),
  );
}

function isUnimplementedError(error: unknown): boolean {
  if (
    typeof error === 'object' &&
    error &&
    'code' in error &&
    (error.code === 'UNIMPLEMENTED' || error.code === 12)
  ) {
    return true;
  }
  const msg = error instanceof Error ? error.message : String(error);
  return /\bUNIMPLEMENTED\b|\b404\b|\b501\b/i.test(msg);
}

/** 去重重叠字节，并在 React 状态外保留最近的有界回放片段。 */
function ptyOutputSink(taskId: string, offset: string, data: Uint8Array, checkpoint?: string): void {
  if (!data.byteLength || !/^\d+$/.test(offset)) return;
  const end = BigInt(offset);
  const previous =
    outputOffsets.get(taskId) ?? (checkpoint && /^\d+$/.test(checkpoint) ? BigInt(checkpoint) : 0n);
  if (end <= previous) return;
  const start = end - BigInt(data.byteLength);
  const chunk = start < previous && start >= 0n ? data.subarray(Number(previous - start)) : data;
  outputOffsets.set(taskId, end);

  const buffer = outputBuffers.get(taskId) ?? { bytes: 0, frames: [] };
  const saved = Uint8Array.from(
    chunk.subarray(Math.max(0, chunk.byteLength - OUTPUT_BUFFER_BYTES)),
  );
  const numericOffset = Number(end);
  buffer.frames.push({ data: saved, offset: numericOffset });
  buffer.bytes += saved.byteLength;
  while (buffer.bytes > OUTPUT_BUFFER_BYTES || buffer.frames.length > OUTPUT_BUFFER_FRAMES) {
    buffer.bytes -= buffer.frames.shift()!.data.byteLength;
  }
  outputBuffers.delete(taskId);
  outputBuffers.set(taskId, buffer);
  if (outputBuffers.size > OUTPUT_BUFFER_TASKS) {
    const oldest = outputBuffers.keys().next().value;
    if (oldest !== undefined) outputBuffers.delete(oldest);
  }

  for (const listener of ptyOutputListeners.get(taskId) ?? []) {
    listener(chunk, numericOffset);
  }
}

const ptyOutputListeners = new Map<string, Set<PtyOutputListener>>();

const MIN_DRAWER_HEIGHT = 160; // 终端抽屉允许的最小像素高度
const MAX_DRAWER_HEIGHT = 600; // 终端抽屉允许的最大像素高度
