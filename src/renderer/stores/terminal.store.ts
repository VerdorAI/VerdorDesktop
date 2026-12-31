/**
 * `[Renderer]` 后台任务（BackgroundTask）分桶列表、只读历史日志分片、时间线事件与交互式 PTY 终端状态管理模块。
 *
 * @remarks
 * 管理工作区及会话作用域内的双桶后台任务（`tasks` 与 `sessionTasksBySessionId`）、
 * PTY 视口所有权（`viewportOwners`）、终端尺寸同步、历史日志有序分片（`historyByTaskId`）、
 * 结构化调度时间线（`timelineEventsByTaskId`）以及来自守护进程的增量背景帧应用。
 * 对应设计与故障复盘见 `design/0012`、`design/0081`、`design/0085` 与 `incidents/0017`（15s 轮询定时器终态自清）。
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
  type TaskStatus,
  type TaskTimelineEvent__Output,
} from '@shared/types/index';
import { rendererI18n } from '@/i18n';
import { extractProjectName } from '@/lib/format';
import { getVerdorClient } from '@/platform/runtime';
import { resolveNodeHomeDir, useConnectionStore } from './connection.store';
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
 * 判断后台任务是否属于「侧栏会话卡片后台运行中」的活跃会话级任务。
 *
 * @remarks
 * - 严格限定归属特定会话（`sessionId` 非空且非工作区级用户交互终端 `TASK_SCOPE_WORKSPACE` / `TASK_CATEGORY_USER_PTY`）；
 * - `TASK_STATUS_RUNNING` 全部视为运行中（含 Agent PTY、常驻开发服务、`ACP` 托管终端、外部异步命令与执行中的定时任务）；
 * - `TASK_STATUS_SCHEDULED` 仅计入会话级临时/非持久定时任务，显式排除持久化 Cron / 自动化投影（`durable` / `automationId`），
 *   避免长期挂机自动化导致侧栏卡片永久转圈（与后端 `actor_foreground_phase.go` 同源）。
 */
export function isSessionBackgroundTaskRunning(
  task: BackgroundTaskSummary__Output,
): boolean {
  const sid = (task.sessionId ?? '').trim();
  if (!sid) return false;
  if (task.scope === 'TASK_SCOPE_WORKSPACE') return false;
  if (task.category === 'TASK_CATEGORY_USER_PTY' || task.kind === 'user_pty') return false;
  if (task.status === 'TASK_STATUS_RUNNING') return true;
  if (task.status === 'TASK_STATUS_SCHEDULED') {
    if (task.scheduleMeta?.durable) return false;
    if ((task.scheduleMeta?.automationId ?? '').trim() !== '') return false;
    return true;
  }
  return false;
}

/** 侧栏后台运行会话索引快照（支持多节点精确复合键与单节点 `'default'` 回退）。 */
export interface SidebarRunningBgTaskIndex {
  readonly scopedKeys: ReadonlySet<string>;
  readonly defaultSessionIds: ReadonlySet<string>;
}

const EMPTY_SIDEBAR_RUNNING_BG_TASK_INDEX: SidebarRunningBgTaskIndex = {
  scopedKeys: new Set<string>(),
  defaultSessionIds: new Set<string>(),
};

/**
 * 低频 Zustand 原始值选择器：汇总全节点存在运行中会话级后台任务的会话稳定签名。
 *
 * @remarks
 * 仅在有会话启动或结束后台终端/任务时发生字符串变化；终端日志流、偏移推进、抽屉开关、
 * 工作区用户终端与历史任务加载均返回相同字符串，确保侧栏列表 0 次无效重渲染（`BUG 0191`）。
 */
export function selectSidebarRunningBgTaskSig(state: TerminalStoreState): string {
  const keys = new Set<string>();
  const collectBucket = (
    nodeKey: string,
    tasks: readonly BackgroundTaskSummary__Output[],
    sessionBuckets: Readonly<Record<string, readonly BackgroundTaskSummary__Output[]>>,
  ) => {
    for (const task of tasks) {
      if (isSessionBackgroundTaskRunning(task)) {
        keys.add(`${nodeKey}::${task.sessionId.trim()}`);
      }
    }
    for (const list of Object.values(sessionBuckets)) {
      for (const task of list) {
        if (isSessionBackgroundTaskRunning(task)) {
          keys.add(`${nodeKey}::${task.sessionId.trim()}`);
        }
      }
    }
  };

  const activeNodeKey = (state.activeNodeId || '').trim() || 'default';
  collectBucket(activeNodeKey, state.tasks, state.sessionTasksBySessionId);
  for (const [rawNodeId, bucket] of Object.entries(state.byNode)) {
    const nodeKey = rawNodeId.trim() || 'default';
    if (nodeKey === activeNodeKey) continue;
    collectBucket(nodeKey, bucket.tasks, bucket.sessionTasksBySessionId);
  }

  if (keys.size === 0) return '';
  return Array.from(keys).sort().join('\n');
}

/**
 * 将 {@link selectSidebarRunningBgTaskSig} 产出的低频签名解析为 O(1) 查询索引。
 */
export function parseSidebarRunningBgTaskSig(sig: string): SidebarRunningBgTaskIndex {
  if (!sig) return EMPTY_SIDEBAR_RUNNING_BG_TASK_INDEX;
  const scopedKeys = new Set<string>();
  const defaultSessionIds = new Set<string>();
  for (const entry of sig.split('\n')) {
    if (!entry) continue;
    const sep = entry.indexOf('::');
    if (sep <= 0) {
      defaultSessionIds.add(entry);
      continue;
    }
    const nodeKey = entry.slice(0, sep);
    const sid = entry.slice(sep + 2);
    if (!sid) continue;
    scopedKeys.add(entry);
    if (nodeKey === 'default') {
      defaultSessionIds.add(sid);
    }
  }
  return { scopedKeys, defaultSessionIds };
}

/**
 * 来自全局 `NoticeFrame.backgroundTask` 的轻量后台任务状态通知载荷。
 */
export interface BackgroundTaskNoticePayload {
  readonly taskId?: string;
  readonly sessionId?: string;
  readonly workspaceRoot?: string;
  readonly scope?: TaskScope | string;
  readonly status?: TaskStatus | string;
  readonly title?: string;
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

/**
 * 聊天 Markdown 代码块内联快捷终端抽屉的持久化槽位状态（抗虚拟列表滚动卸载，`design/0104`）。
 */
export interface InlineQuickShellSlot {
  /** 关联的快捷终端任务 ID。 */
  readonly taskId: string;
  /** 内联抽屉是否处于展开态。 */
  readonly open: boolean;
  /** 内联 PTY 容器高度（像素，默认 200，拖拽限幅 160..420）。 */
  readonly heightPx: number;
  /** 可选所属会话 ID（便于切换或删除会话时按会话清理）。 */
  readonly sessionId?: string;
  /** 可选关联节点 ID。 */
  readonly nodeId?: string;
  /** 可选是否已转交至右侧终端面板展开（降级为轻量提示条）。 */
  readonly handedOffToRightSide?: boolean;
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
  /** 按稳定围栏键持久化的代码块内联快捷终端抽屉槽位（抗虚拟列表卸载，`design/0104`）。 */
  inlineQuickShellByBlockKey: Record<string, InlineQuickShellSlot>;
  /** 写入或替换指定代码块的内联快捷终端抽屉状态。 */
  setInlineQuickShellSlot: (blockKey: string, slot: InlineQuickShellSlot) => void;
  /** 局部更新指定代码块的内联快捷终端抽屉状态（自动钳位高度在 160–420px）。 */
  updateInlineQuickShellSlot: (blockKey: string, patch: Partial<InlineQuickShellSlot>) => void;
  /** 清除指定代码块的内联快捷终端抽屉状态。 */
  clearInlineQuickShellSlot: (blockKey: string) => void;
  /** 清除归属指定会话的全部内联快捷终端抽屉状态。 */
  clearSessionInlineQuickShellSlots: (sessionId: string) => void;

  /**
   * 原子水合指定会话的后台任务分桶（来自快照、重连附着或定向刷新），绝不冲刷工作区任务。
   */
  hydrateSessionTasks: (
    sessionId: string,
    sessionTasks: BackgroundTaskSummary__Output[],
    nodeId?: string,
  ) => void;
  /**
   * 单条实时 upsert 会话级或工作区级后台任务（响应 `SessionServerFrame.backgroundTaskUpdated`）。
   */
  upsertSessionTask: (task: BackgroundTaskSummary__Output, nodeId?: string) => void;
  /**
   * 消费全局 `NoticeFrame.backgroundTask` 通知，0ms 同步任意（含非活跃与远端节点）会话的后台任务运行态。
   */
  applyBackgroundTaskNotice: (notice: BackgroundTaskNoticePayload, nodeId?: string) => void;
  /**
   * 轻量拉取目标节点当前内存活跃的全部会话级后台任务（无 `sessionId`/`workspaceRoot` 过滤，零 SQLite 扫描），
   * 用于冷启动、建连、多设备上线与 `noticeGap` 恢复后同步所有侧栏会话的后台运行态。
   */
  refreshActiveSessionTasks: (nodeId?: string) => Promise<BackgroundTaskSummary__Output[]>;
  /**
   * 拉取指定会话的全部后台任务（含历史与关联自动化），按节点分桶与单调代次防切会话迟到响应覆盖。
   */
  refreshSessionTasks: (
    sessionId: string,
    nodeId?: string,
  ) => Promise<BackgroundTaskSummary__Output[]>;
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
    opts?: { tailBytes?: number; force?: boolean; nodeId?: string },
  ) => Promise<TaskHistoryState | null>;
  /**
   * 向前分页加载更早历史日志并头插至有序分片列表（过滤重叠区并递增 `version`）。
   */
  loadEarlierHistory: (
    taskId: string,
    chunkBytes?: number,
    nodeId?: string,
  ) => Promise<TaskHistoryState | null>;
  /**
   * 删除指定已结束后台任务的历史持久化记录与本地缓存；若正选中该任务则自动切至下一可用任务。
   */
  deleteTaskHistory: (
    taskId: string,
    nodeId?: string,
  ) => Promise<DeleteBackgroundTaskHistoryResponse__Output>;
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
    nodeId?: string,
  ) => Promise<ControlBackgroundResponse__Output>;
  /** 通知后端调整指定任务 PTY 的列数与行数。 */
  resizeTask: (
    taskId: string,
    cols: number,
    rows: number,
    nodeId?: string,
  ) => Promise<ControlBackgroundResponse__Output>;
  /** 声明当前客户端接管指定任务的活跃视口尺寸控制权。 */
  claimViewport: (
    taskId: string,
    cols: number,
    rows: number,
    nodeId?: string,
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
  subscribeTaskOutput: (
    taskId: string,
    listener: PtyOutputListener,
    replay?: boolean,
    nodeId?: string,
  ) => () => void;
  /** 切换指定 Agent 后台任务的键盘介入解锁状态（支持跨节点定向路由）。 */
  setAgentInputUnlocked: (taskId: string, unlocked: boolean, nodeId?: string) => void;
  /** 切换指定终端任务的暂停滚屏标志（支持跨节点定向路由）。 */
  toggleScrollPaused: (taskId: string, nodeId?: string) => void;
  /** 开关指定终端任务的 `⌘F` 搜索栏状态（支持跨节点定向路由）。 */
  setSearchOpen: (taskId: string, open: boolean, nodeId?: string) => void;
  /** 将顶层字段原子切换投影至目标节点分桶（无损保留其他节点状态）。 */
  projectNode: (nodeId: string) => void;
  /** 单节点断连时仅清理该节点的任务分桶、流监听与输出缓冲（保留其他在线节点）。 */
  resetNode: (nodeId: string) => void;
  /** 清空任务列表、分桶缓存、历史分片、选中态与流式偏移（保留本地抽屉开关与高度偏好）。 */
  reset: () => void;
}

function resolveTerminalNodeId(explicit?: string | null): string {
  const clean = (explicit ?? '').trim();
  if (clean && clean !== 'default') return clean;
  const conn = useConnectionStore.getState();
  return (conn.focusedNodeId || conn.activeNodeId || '').trim() || 'default';
}

function isSameTerminalNode(currentActiveNodeId: string, targetNodeId: string): boolean {
  return resolveTerminalNodeId(currentActiveNodeId) === resolveTerminalNodeId(targetNodeId);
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
  inlineQuickShellByBlockKey: {},

  setInlineQuickShellSlot: (blockKey, slot) => {
    const cleanKey = blockKey.trim();
    if (!cleanKey) return;
    const clampedHeight = Math.max(160, Math.min(420, Math.round(slot.heightPx || 200)));
    set((prev) => ({
      inlineQuickShellByBlockKey: {
        ...prev.inlineQuickShellByBlockKey,
        [cleanKey]: { ...slot, heightPx: clampedHeight },
      },
    }));
  },

  updateInlineQuickShellSlot: (blockKey, patch) => {
    const cleanKey = blockKey.trim();
    if (!cleanKey) return;
    set((prev) => {
      const existing = prev.inlineQuickShellByBlockKey[cleanKey];
      if (!existing) return prev;
      const nextHeight =
        patch.heightPx !== undefined
          ? Math.max(160, Math.min(420, Math.round(patch.heightPx)))
          : existing.heightPx;
      return {
        inlineQuickShellByBlockKey: {
          ...prev.inlineQuickShellByBlockKey,
          [cleanKey]: { ...existing, ...patch, heightPx: nextHeight },
        },
      };
    });
  },

  clearInlineQuickShellSlot: (blockKey) => {
    const cleanKey = blockKey.trim();
    if (!cleanKey) return;
    set((prev) => {
      if (!(cleanKey in prev.inlineQuickShellByBlockKey)) return prev;
      const next = { ...prev.inlineQuickShellByBlockKey };
      delete next[cleanKey];
      return { inlineQuickShellByBlockKey: next };
    });
  },

  clearSessionInlineQuickShellSlots: (sessionId) => {
    const cleanSid = sessionId.trim();
    if (!cleanSid) return;
    set((prev) => {
      let mutated = false;
      const next: Record<string, InlineQuickShellSlot> = {};
      for (const [key, slot] of Object.entries(prev.inlineQuickShellByBlockKey)) {
        if (slot.sessionId === cleanSid) {
          mutated = true;
          continue;
        }
        next[key] = slot;
      }
      return mutated ? { inlineQuickShellByBlockKey: next } : prev;
    });
  },

  hydrateSessionTasks: (sessionId, sessionTasks, explicitNodeId) => {
    const trimmedSessionId = sessionId.trim();
    if (!trimmedSessionId) return;
    const rawNode = (explicitNodeId ?? '').trim();
    const targetNodeId =
      rawNode && rawNode !== 'default' ? rawNode : resolveTerminalNodeId(get().activeNodeId);
    const deduped = dedupeTaskList(sessionTasks.map((t) => normalizeBackgroundTaskSummary(t)))
      .filter((task) => !isTaskRecentlyDeleted(targetNodeId, task.taskId));
    for (const task of deduped) {
      recordTaskMutationSeq(targetNodeId, task.taskId);
      if (isTaskStatusTerminal(task.status)) {
        clearWatch(makeTerminalTaskKey(targetNodeId, task.taskId));
        if (targetNodeId !== 'default') clearWatch(makeTerminalTaskKey('default', task.taskId));
      }
    }
    set((prev) =>
      applyTerminalNodePatch(prev, targetNodeId, (bucket) => {
        const meta = syncTaskMetaMaps(bucket, deduped);
        const watchedTaskIds = pruneTerminalWatches(bucket.watchedTaskIds, deduped);
        return {
          sessionTasksBySessionId: {
            ...bucket.sessionTasksBySessionId,
            [trimmedSessionId]: deduped,
          },
          ...meta,
          ...(watchedTaskIds ? { watchedTaskIds } : {}),
        };
      }),
    );
  },

  upsertSessionTask: (task, explicitNodeId) => {
    const normalized = normalizeBackgroundTaskSummary(task);
    if (!normalized.taskId) return;
    const rawNode = (explicitNodeId ?? '').trim();
    const targetNodeId =
      rawNode && rawNode !== 'default' ? rawNode : resolveTerminalNodeId(get().activeNodeId);
    if (isTaskRecentlyDeleted(targetNodeId, normalized.taskId)) return;
    recordTaskMutationSeq(targetNodeId, normalized.taskId);
    if (isTaskStatusTerminal(normalized.status)) {
      clearWatch(makeTerminalTaskKey(targetNodeId, normalized.taskId));
      if (targetNodeId !== 'default') clearWatch(makeTerminalTaskKey('default', normalized.taskId));
    }
    set((prev) =>
      applyTerminalNodePatch(prev, targetNodeId, (bucket) =>
        upsertNormalizedTaskIntoBucket(bucket, normalized),
      ),
    );
  },

  applyBackgroundTaskNotice: (notice, explicitNodeId) => {
    const taskId = (notice?.taskId ?? '').trim();
    const sid = (notice?.sessionId ?? '').trim();
    if (!taskId || !sid) return;
    const parsed = normalizeBackgroundTaskSummary({
      taskId,
      sessionId: sid,
      workspaceRoot: notice.workspaceRoot ?? '',
      scope: notice.scope,
      status: notice.status,
      title: notice.title ?? '',
    });
    if (parsed.scope === 'TASK_SCOPE_WORKSPACE') return;
    const rawNode = (explicitNodeId ?? '').trim();
    const targetNodeId =
      rawNode && rawNode !== 'default' ? rawNode : resolveTerminalNodeId(get().activeNodeId);
    if (isTaskRecentlyDeleted(targetNodeId, taskId)) return;
    if (isTaskStatusTerminal(parsed.status)) {
      clearWatch(makeTerminalTaskKey(targetNodeId, taskId));
      if (targetNodeId !== 'default') clearWatch(makeTerminalTaskKey('default', taskId));
    }
    let shouldRecordMutation = false;
    set((prev) =>
      applyTerminalNodePatch(prev, targetNodeId, (bucket) => {
        const prevList = bucket.sessionTasksBySessionId[sid] ?? [];
        const existingIdx = prevList.findIndex((item) => item.taskId === taskId);
        if (existingIdx >= 0) {
          shouldRecordMutation = true;
          const existing = prevList[existingIdx];
          const nextTitle = parsed.title || existing.title;
          const nextWsRoot = parsed.workspaceRoot || existing.workspaceRoot;
          if (
            existing.status === parsed.status &&
            existing.title === nextTitle &&
            existing.workspaceRoot === nextWsRoot
          ) {
            return {};
          }
          const updated: BackgroundTaskSummary__Output = {
            ...existing,
            status: parsed.status,
            title: nextTitle,
            workspaceRoot: nextWsRoot,
          };
          const nextList = prevList.slice();
          nextList[existingIdx] = updated;
          const hasLegacyCopy = bucket.tasks.some((item) => item.taskId === taskId);
          const watchedTaskIds = pruneTerminalWatches(bucket.watchedTaskIds, [updated]);
          return {
            ...(hasLegacyCopy ? { tasks: upsertTaskInList(bucket.tasks, updated) } : {}),
            sessionTasksBySessionId: {
              ...bucket.sessionTasksBySessionId,
              [sid]: nextList,
            },
            ...(watchedTaskIds ? { watchedTaskIds } : {}),
          };
        }
        // 未知任务仅在明确进入 RUNNING 时即时落壳；
        // Notice 载荷不含 scheduleMeta（durable/automationId），TASK_STATUS_SCHEDULED 不提前落壳，
        // 交由上层 refreshActiveSessionTasks 拉回完整元数据后再决定是否点亮侧栏后台运行指示器。
        if (parsed.status !== 'TASK_STATUS_RUNNING') {
          return {};
        }
        shouldRecordMutation = true;
        const created: BackgroundTaskSummary__Output = {
          ...parsed,
          scope:
            parsed.scope && parsed.scope !== 'TASK_SCOPE_UNSPECIFIED'
              ? parsed.scope
              : 'TASK_SCOPE_SESSION',
          createdUnixMs: '0',
          updatedUnixMs: '0',
        };
        return {
          sessionTasksBySessionId: {
            ...bucket.sessionTasksBySessionId,
            [sid]: [...prevList, created],
          },
        };
      }),
    );
    if (shouldRecordMutation) {
      recordTaskMutationSeq(targetNodeId, taskId);
    }
  },

  refreshActiveSessionTasks: async (explicitNodeId) => {
    const rawNode = (explicitNodeId ?? '').trim();
    const targetNodeId =
      rawNode && rawNode !== 'default' ? rawNode : resolveTerminalNodeId(get().activeNodeId);
    const client = getScopedTerminalClient(targetNodeId);
    if (typeof client.listBackgroundTasks !== 'function') return [];
    const gen = (activeSessionTasksFetchGenByNode.get(targetNodeId) ?? 0) + 1;
    activeSessionTasksFetchGenByNode.set(targetNodeId, gen);
    const fetchTermGen = terminalGeneration;
    const fetchStartSeq = localTaskMutationSeq;
    try {
      const rawTasks = await client.listBackgroundTasks({
        scope: 'TASK_SCOPE_SESSION',
        includeHistorical: false,
      });
      if (
        fetchTermGen !== terminalGeneration ||
        activeSessionTasksFetchGenByNode.get(targetNodeId) !== gen
      ) {
        return [];
      }
      const activeTasks = dedupeTaskList(
        rawTasks
          .map((t) => normalizeBackgroundTaskSummary(t))
          .filter((t) => Boolean(t.sessionId?.trim()) && t.scope !== 'TASK_SCOPE_WORKSPACE'),
      );
      const activeIds = new Set(activeTasks.map((t) => t.taskId));
      const retiredTaskIds: string[] = [];
      const appliedActiveTaskIds: string[] = [];
      set((prev) =>
        applyTerminalNodePatch(prev, targetNodeId, (bucket) => {
          let changed = false;
          const nextSessionBuckets: Record<string, BackgroundTaskSummary__Output[]> = {
            ...bucket.sessionTasksBySessionId,
          };
          const retiredTasks: BackgroundTaskSummary__Output[] = [];

          // 严格基于客户端单调变更序号（零跨机时钟比较）对齐服务端已消失的陈旧活跃任务，
          // 既可即时收敛远端时钟超前的已退出任务，也绝不误杀 RPC 在途新启动的任务。
          for (const [sid, list] of Object.entries(bucket.sessionTasksBySessionId)) {
            let listMutated = false;
            const nextList = list.map((item) => {
              if (
                isSessionBackgroundTaskRunning(item) &&
                !activeIds.has(item.taskId) &&
                getTaskMutationSeq(targetNodeId, item.taskId) <= fetchStartSeq
              ) {
                listMutated = true;
                changed = true;
                retiredTaskIds.push(item.taskId);
                const settled: BackgroundTaskSummary__Output = {
                  ...item,
                  status: 'TASK_STATUS_EXITED',
                };
                retiredTasks.push(settled);
                return settled;
              }
              return item;
            });
            if (listMutated) {
              nextSessionBuckets[sid] = nextList;
            }
          }

          let nextTasks = bucket.tasks;
          let legacyTasksChanged = false;
          if (retiredTasks.length > 0 && nextTasks.length > 0) {
            const retiredById = new Map(retiredTasks.map((item) => [item.taskId, item]));
            nextTasks = nextTasks.map((item) => {
              const settled = retiredById.get(item.taskId);
              if (settled) {
                legacyTasksChanged = true;
                return settled;
              }
              return item;
            });
          }

          for (const task of activeTasks) {
            if (isTaskRecentlyDeleted(targetNodeId, task.taskId)) continue;
            const sid = task.sessionId.trim();
            const prevList = nextSessionBuckets[sid] ?? [];
            const idx = prevList.findIndex((item) => item.taskId === task.taskId);
            if (idx < 0) {
              nextSessionBuckets[sid] = [...prevList, task];
              appliedActiveTaskIds.push(task.taskId);
              changed = true;
            } else {
              const existing = prevList[idx];
              const mutatedDuringFetch =
                getTaskMutationSeq(targetNodeId, task.taskId) > fetchStartSeq;
              // 若该任务在 RPC 在途期间已收到更晚的终态 Notice/事件，仅补齐静态富字段绝不复活为活跃态。
              const merged: BackgroundTaskSummary__Output =
                mutatedDuringFetch && isTaskStatusTerminal(existing.status)
                  ? {
                      ...task,
                      status: existing.status,
                      title: existing.title || task.title,
                      workspaceRoot: existing.workspaceRoot || task.workspaceRoot,
                    }
                  : task;
              if (
                existing.status !== merged.status ||
                existing.updatedUnixMs !== merged.updatedUnixMs ||
                existing.title !== merged.title ||
                existing.category !== merged.category ||
                existing.command !== merged.command ||
                existing.scheduleMeta !== merged.scheduleMeta
              ) {
                const copy = prevList.slice();
                copy[idx] = merged;
                nextSessionBuckets[sid] = copy;
                appliedActiveTaskIds.push(task.taskId);
                changed = true;
              }
            }
            if (nextTasks.some((item) => item.taskId === task.taskId)) {
              const latest =
                nextSessionBuckets[sid]?.find((item) => item.taskId === task.taskId) ?? task;
              nextTasks = upsertTaskInList(nextTasks, latest);
              legacyTasksChanged = true;
              changed = true;
            }
          }

          if (!changed) return {};
          const meta = activeTasks.length > 0 ? syncTaskMetaMaps(bucket, activeTasks) : {};
          const watchedTaskIds = pruneTerminalWatches(bucket.watchedTaskIds, retiredTasks);
          return {
            ...(legacyTasksChanged ? { tasks: nextTasks } : {}),
            sessionTasksBySessionId: nextSessionBuckets,
            ...meta,
            ...(watchedTaskIds ? { watchedTaskIds } : {}),
          };
        }),
      );
      for (const tid of appliedActiveTaskIds) {
        recordTaskMutationSeq(targetNodeId, tid);
      }
      for (const tid of retiredTaskIds) {
        clearWatch(makeTerminalTaskKey(targetNodeId, tid));
        if (targetNodeId !== 'default') clearWatch(makeTerminalTaskKey('default', tid));
      }
      return activeTasks;
    } catch {
      return [];
    }
  },

  refreshSessionTasks: async (sessionId, explicitNodeId) => {
    const trimmed = sessionId.trim();
    if (!trimmed) return [];
    const rawNode = (explicitNodeId ?? '').trim();
    const targetNodeId =
      rawNode && rawNode !== 'default' ? rawNode : resolveTerminalNodeId(get().activeNodeId);
    const gen = (sessionFetchGenByNode.get(targetNodeId) ?? 0) + 1;
    sessionFetchGenByNode.set(targetNodeId, gen);
    const fetchTermGen = terminalGeneration;
    try {
      const rawTasks = await getScopedTerminalClient(targetNodeId).listBackgroundTasks({
        sessionId: trimmed,
        includeHistorical: true,
        includeAutomations: true,
      });
      if (
        fetchTermGen !== terminalGeneration ||
        sessionFetchGenByNode.get(targetNodeId) !== gen ||
        (!rawNode && !isSameTerminalNode(get().activeNodeId, targetNodeId))
      ) {
        return readTerminalNodeBucket(get(), targetNodeId).sessionTasksBySessionId[trimmed] ?? [];
      }
      const normalized = dedupeTaskList(rawTasks.map((t) => normalizeBackgroundTaskSummary(t)))
        .filter((task) => !isTaskRecentlyDeleted(targetNodeId, task.taskId));
      get().hydrateSessionTasks(trimmed, normalized, targetNodeId);
      return normalized;
    } catch {
      return readTerminalNodeBucket(get(), targetNodeId).sessionTasksBySessionId[trimmed] ?? [];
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
      if (gen !== workspaceFetchGen || revision !== taskListRevision || !isSameTerminalNode(get().activeNodeId, targetNodeId)) {
        return get().tasks;
      }
      const normalized = dedupeTaskList(rawTasks.map((t) => normalizeBackgroundTaskSummary(t)))
        .filter((task) => !isTaskRecentlyDeleted(targetNodeId, task.taskId));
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
      if (revision !== taskListRevision || !isSameTerminalNode(get().activeNodeId, targetNodeId)) return get().tasks;
      const tasks = dedupeTaskList(rawTasks.map((t) => normalizeBackgroundTaskSummary(t)))
        .filter((task) => !isTaskRecentlyDeleted(targetNodeId, task.taskId));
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
    const rawNode = (opts?.nodeId ?? '').trim();
    const targetNodeId =
      rawNode && rawNode !== 'default' ? rawNode : resolveTerminalNodeId(get().activeNodeId);
    const initialBucket = readTerminalNodeBucket(get(), targetNodeId);
    const existing = initialBucket.historyByTaskId[taskId];
    if (!opts?.force && (existing?.loading || existing?.loaded)) {
      return existing;
    }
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
      set((prev) =>
        applyTerminalNodePatch(prev, targetNodeId, (bucket) => ({
          historyByTaskId: { ...bucket.historyByTaskId, [taskId]: fallback },
        })),
      );
      return fallback;
    }

    const generation = terminalGeneration;
    set((prev) =>
      applyTerminalNodePatch(prev, targetNodeId, (bucket) => {
        const prevEntry = bucket.historyByTaskId[taskId];
        return {
          historyByTaskId: {
            ...bucket.historyByTaskId,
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
      }),
    );

    try {
      const res = await client.getBackgroundTaskHistory({
        taskId,
        tailBytes: opts?.tailBytes ?? DEFAULT_HISTORY_CHUNK_BYTES,
        eventLimit: DEFAULT_HISTORY_EVENT_LIMIT,
      });
      if (generation !== terminalGeneration) return null;
      if (res.task) {
        get().upsertSessionTask(res.task, targetNodeId);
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
      set((prev) =>
        applyTerminalNodePatch(prev, targetNodeId, (bucket) => {
          const prevEntry = bucket.historyByTaskId[taskId];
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
          const prevLatestBig = parseOffsetBigInt(bucket.latestOffsets[taskId]);
          const nextLatestOffset =
            endOffsetBig > prevLatestBig
              ? res.endOffset
              : (bucket.latestOffsets[taskId] ?? res.endOffset);
          return {
            historyByTaskId: {
              ...bucket.historyByTaskId,
              [taskId]: nextEntry,
            },
            timelineEventsByTaskId: {
              ...bucket.timelineEventsByTaskId,
              [taskId]: mergeTimelineEvents(
                bucket.timelineEventsByTaskId[taskId] ?? [],
                incomingEvents,
              ),
            },
            latestOffsets: {
              ...bucket.latestOffsets,
              [taskId]: nextLatestOffset,
            },
          };
        }),
      );
      return committed;
    } catch (err) {
      if (generation !== terminalGeneration) return null;
      if (isUnimplementedError(err)) {
        let fallbackEntry: TaskHistoryState | null = null;
        set((prev) =>
          applyTerminalNodePatch(prev, targetNodeId, (bucket) => {
            const prevEntry = bucket.historyByTaskId[taskId];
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
                ...bucket.historyByTaskId,
                [taskId]: fallbackEntry,
              },
            };
          }),
        );
        return fallbackEntry;
      }
      const message = err instanceof Error ? err.message : String(err);
      let erroredEntry: TaskHistoryState | null = null;
      set((prev) =>
        applyTerminalNodePatch(prev, targetNodeId, (bucket) => {
          const prevEntry = bucket.historyByTaskId[taskId];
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
              ...bucket.historyByTaskId,
              [taskId]: erroredEntry,
            },
          };
        }),
      );
      return erroredEntry;
    }
  },

  loadEarlierHistory: async (taskId, chunkBytes = DEFAULT_HISTORY_CHUNK_BYTES, explicitNodeId) => {
    if (!taskId) return null;
    const rawNode = (explicitNodeId ?? '').trim();
    const targetNodeId =
      rawNode && rawNode !== 'default' ? rawNode : resolveTerminalNodeId(get().activeNodeId);
    const current = readTerminalNodeBucket(get(), targetNodeId).historyByTaskId[taskId];
    if (!current || !current.loaded || current.loading || current.loadingEarlier) {
      return current ?? null;
    }
    const oldestBig = parseOffsetBigInt(current.oldestLoadedOffset);
    const earliestBig = parseOffsetBigInt(current.earliestAvailableOffset);
    if (!current.hasMoreBefore || oldestBig <= earliestBig) {
      if (current.hasMoreBefore) {
        set((prev) =>
          applyTerminalNodePatch(prev, targetNodeId, (bucket) => {
            const entry = bucket.historyByTaskId[taskId];
            if (!entry) return {};
            return {
              historyByTaskId: {
                ...bucket.historyByTaskId,
                [taskId]: { ...entry, hasMoreBefore: false },
              },
            };
          }),
        );
      }
      return readTerminalNodeBucket(get(), targetNodeId).historyByTaskId[taskId] ?? null;
    }

    const client = getScopedTerminalClient(targetNodeId);
    if (typeof client.getBackgroundTaskHistory !== 'function') {
      return current;
    }

    const generation = terminalGeneration;
    const beforeOffset = current.oldestLoadedOffset;
    set((prev) =>
      applyTerminalNodePatch(prev, targetNodeId, (bucket) => {
        const entry = bucket.historyByTaskId[taskId];
        if (!entry) return {};
        return {
          historyByTaskId: {
            ...bucket.historyByTaskId,
            [taskId]: { ...entry, loadingEarlier: true, error: undefined },
          },
        };
      }),
    );

    try {
      const res = await client.getBackgroundTaskHistory({
        taskId,
        beforeOffset,
        tailBytes: chunkBytes,
        eventLimit: 0,
      });
      if (generation !== terminalGeneration) return null;

      let updated: TaskHistoryState | null = null;
      set((prev) =>
        applyTerminalNodePatch(prev, targetNodeId, (bucket) => {
          const entry = bucket.historyByTaskId[taskId];
          if (!entry) return {};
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
              ...bucket.historyByTaskId,
              [taskId]: nextEntry,
            },
          };
        }),
      );
      return updated;
    } catch (err) {
      if (generation !== terminalGeneration) return null;
      const message = err instanceof Error ? err.message : String(err);
      let errored: TaskHistoryState | null = null;
      set((prev) =>
        applyTerminalNodePatch(prev, targetNodeId, (bucket) => {
          const entry = bucket.historyByTaskId[taskId];
          if (!entry) return {};
          errored = { ...entry, loadingEarlier: false, error: message };
          return {
            historyByTaskId: {
              ...bucket.historyByTaskId,
              [taskId]: errored,
            },
          };
        }),
      );
      return errored;
    }
  },

  deleteTaskHistory: async (taskId, explicitNodeId) => {
    const rawNode = (explicitNodeId ?? '').trim();
    const targetNodeId =
      rawNode && rawNode !== 'default' ? rawNode : resolveTerminalNodeId(get().activeNodeId);
    const taskKey = makeTerminalTaskKey(targetNodeId, taskId);
    clearWatch(taskKey);
    if (targetNodeId !== 'default') clearWatch(makeTerminalTaskKey('default', taskId));
    const client = getScopedTerminalClient(targetNodeId);
    if (typeof client.deleteBackgroundTaskHistory !== 'function') {
      throw new Error('UNIMPLEMENTED: BackgroundService.DeleteBackgroundTaskHistory');
    }
    const res = await client.deleteBackgroundTaskHistory(taskId);
    outputOffsets.delete(taskKey);
    outputBuffers.delete(taskKey);
    // 递增列表代次并写入短时删除墓碑，彻底阻止在途 listBackgroundTasks 或延迟 NoticeFrame 将刚删除任务复活回列表。
    taskListRevision++;
    workspaceFetchGen++;
    sessionFetchGenByNode.set(targetNodeId, (sessionFetchGenByNode.get(targetNodeId) ?? 0) + 1);
    activeSessionTasksFetchGenByNode.set(
      targetNodeId,
      (activeSessionTasksFetchGenByNode.get(targetNodeId) ?? 0) + 1,
    );
    markTaskRecentlyDeleted(targetNodeId, taskId);

    set((prev) =>
      applyTerminalNodePatch(prev, targetNodeId, (bucket) =>
        removeTaskFromTerminalBucket(bucket, taskId),
      ),
    );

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
    const rawRoot = (req.workspaceRoot ?? '').trim();
    const nodeHomeDir = resolveNodeHomeDir(useConnectionStore.getState(), targetNodeId)
      .trim()
      .replace(/[\\/]+$/, '');
    const normalizedRoot = rawRoot.replace(/[\\/]+$/, '');
    const isHomeRoot = !rawRoot || (Boolean(nodeHomeDir) && normalizedRoot === nodeHomeDir);
    const defaultTitle = isHomeRoot
      ? rendererI18n.t('rightSide:terminal.tab.homeRootTitle')
      : `Shell · ${extractProjectName(rawRoot)}`;
    const rawTask = await client.createUserTerminal({
      ...req,
      title: req.title ?? defaultTitle,
    });
    const task = normalizeBackgroundTaskSummary(rawTask);
    if (!rawRoot && task.workspaceRoot.trim()) {
      // 老版服务 Handshake 未返回 home_dir 时，经首次无项目终端回填宿主机主目录缓存（design/0102）。
      useConnectionStore.getState().rememberNodeHomeDir(targetNodeId, task.workspaceRoot);
    }
    if (terminalGeneration !== generation || !isSameTerminalNode(get().activeNodeId, targetNodeId)) return task;
    useWorkspaceStore.getState().rememberCanonicalRoot(req.workspaceRoot, task.workspaceRoot);
    clearTaskRecentlyDeleted(targetNodeId, task.taskId);
    taskListRevision++;
    set((prev) => ({
      tasks: prev.tasks.some(({ taskId }) => taskId === task.taskId) ? prev.tasks : [...prev.tasks, task],
      activeTaskId: task.taskId,
      drawerOpen: true,
    }));
    return task;
  },

  writeInput: (taskId, data, explicitNodeId) => {
    const rawNode = (explicitNodeId ?? '').trim();
    const targetNodeId =
      rawNode && rawNode !== 'default' ? rawNode : resolveTerminalNodeId(get().activeNodeId);
    return getScopedTerminalClient(targetNodeId).writePtyInput(taskId, data);
  },

  resizeTask: (taskId, cols, rows, explicitNodeId) => {
    const rawNode = (explicitNodeId ?? '').trim();
    const targetNodeId =
      rawNode && rawNode !== 'default' ? rawNode : resolveTerminalNodeId(get().activeNodeId);
    return getScopedTerminalClient(targetNodeId).resizePty(taskId, cols, rows);
  },

  claimViewport: async (taskId, cols, rows, explicitNodeId) => {
    const rawNode = (explicitNodeId ?? '').trim();
    const targetNodeId =
      rawNode && rawNode !== 'default' ? rawNode : resolveTerminalNodeId(get().activeNodeId);
    const response = await getScopedTerminalClient(targetNodeId).claimViewport(taskId, cols, rows);
    const task = response.task ? normalizeBackgroundTaskSummary(response.task) : null;
    if (response.ok) {
      const fallbackOwner = useConnectionStore.getState().connection.clientId;
      set((prev) =>
        applyTerminalNodePatch(prev, targetNodeId, (bucket) => {
          if (task) {
            return upsertNormalizedTaskIntoBucket(bucket, task);
          }
          const nextOwners = fallbackOwner
            ? { ...bucket.viewportOwners, [taskId]: fallbackOwner }
            : bucket.viewportOwners;
          const nextSizes =
            cols > 0 && rows > 0
              ? { ...bucket.taskSizes, [taskId]: { cols, rows } }
              : bucket.taskSizes;
          return {
            viewportOwners: nextOwners,
            taskSizes: nextSizes,
          };
        }),
      );
    }
    return response;
  },

  killTask: async (taskId, force = false) => {
    const targetNodeId = resolveTerminalNodeId(get().activeNodeId);
    const target = findTaskAcrossBuckets(get(), taskId);
    const res = await getScopedTerminalClient(targetNodeId).killBackgroundTask(taskId, force);
    if (res.task && isSameTerminalNode(get().activeNodeId, targetNodeId)) {
      get().upsertSessionTask(res.task);
    }
    if (!isSameTerminalNode(get().activeNodeId, targetNodeId)) return res;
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
    const stateNow = get();
    const resolvedActiveNodeId = resolveTerminalNodeId(stateNow.activeNodeId);
    const rawFrameNode = (frame.nodeId ?? '').trim();
    const targetNodeId =
      rawFrameNode && rawFrameNode !== 'default' ? rawFrameNode : resolvedActiveNodeId;
    const taskKey = makeTerminalTaskKey(targetNodeId, taskId);
    const isActiveTarget =
      !rawFrameNode ||
      rawFrameNode === 'default' ||
      targetNodeId === resolvedActiveNodeId ||
      resolvedActiveNodeId === 'default';
    const watch =
      watches.get(taskKey) ??
      (isActiveTarget ? watches.get(makeTerminalTaskKey(resolvedActiveNodeId, taskId)) : undefined) ??
      (isActiveTarget ? watches.get(makeTerminalTaskKey('default', taskId)) : undefined);
    if (watch) watch.lastActivity = Date.now();
    if (frame.event === 'ptyOutput' && frame.ptyOutput?.data) {
      const checkpoint = isActiveTarget
        ? stateNow.latestOffsets[taskId]
        : stateNow.byNode[targetNodeId]?.latestOffsets[taskId];
      const extraListenerKeys: string[] = [];
      if (isActiveTarget) {
        const activeKey = makeTerminalTaskKey(resolvedActiveNodeId, taskId);
        if (activeKey !== taskKey) extraListenerKeys.push(activeKey);
        const defaultKey = makeTerminalTaskKey('default', taskId);
        if (defaultKey !== taskKey && defaultKey !== activeKey) extraListenerKeys.push(defaultKey);
      }
      ptyOutputSink(taskKey, frame.offset, frame.ptyOutput.data, checkpoint, extraListenerKeys);
      return;
    }

    if (!isActiveTarget) {
      if (frame.event === 'taskTimelineEvent' && frame.taskTimelineEvent) {
        const normalizedEvent = normalizeTaskTimelineEvent(frame.taskTimelineEvent);
        set((prev) => {
          const b = prev.byNode[targetNodeId] ?? createEmptyTerminalBucket();
          const nextOffset =
            frame.offset && parseOffsetBigInt(frame.offset) > parseOffsetBigInt(b.latestOffsets[taskId])
              ? frame.offset
              : b.latestOffsets[taskId];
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
                ...(nextOffset
                  ? { latestOffsets: { ...b.latestOffsets, [taskId]: nextOffset } }
                  : {}),
              },
            },
          };
        });
        return;
      }
      const bgOwner = frame.event === 'viewportOwnerChanged' ? frame.viewportOwnerChanged : undefined;
      const bgSize = frame.event === 'ptyResized' ? frame.ptyResized : bgOwner;
      const bgState = frame.event === 'taskStateChanged' ? frame.taskStateChanged : undefined;
      if (!bgOwner && !bgSize && !bgState) {
        if (frame.event === 'heartbeat') {
          const offset = outputOffsets.get(taskKey)?.toString();
          if (offset && prevOffsetDiffers(stateNow.byNode[targetNodeId]?.latestOffsets[taskId], offset)) {
            set((prev) => {
              const b = prev.byNode[targetNodeId];
              if (!b) return prev;
              return {
                byNode: {
                  ...prev.byNode,
                  [targetNodeId]: {
                    ...b,
                    latestOffsets: { ...b.latestOffsets, [taskId]: offset },
                  },
                },
              };
            });
          }
        }
        return;
      }
      const bgMissing = bgState ? /\bNOT_FOUND\b|\btask.+not found\b/i.test(bgState.message) : false;
      const bgBucket = stateNow.byNode[targetNodeId];
      const bgExistingTask = bgBucket ? findTaskAcrossBuckets(bgBucket, taskId) : undefined;
      const bgAlreadyTerminal = Boolean(bgExistingTask && isTaskStatusTerminal(bgExistingTask.status));
      if (bgMissing && bgAlreadyTerminal) {
        clearWatch(taskKey);
        set((prev) => {
          const b = prev.byNode[targetNodeId];
          if (!b || !b.watchedTaskIds[taskId]) return prev;
          const watchedTaskIds = { ...b.watchedTaskIds };
          delete watchedTaskIds[taskId];
          return {
            byNode: {
              ...prev.byNode,
              [targetNodeId]: { ...b, watchedTaskIds },
            },
          };
        });
        return;
      }
      const bgStatus = bgMissing ? 'TASK_STATUS_FAILED' : bgState?.status;
      const bgEnded = Boolean(bgStatus && isTaskStatusTerminal(bgStatus));
      if (bgEnded) clearWatch(taskKey);
      set((prev) => {
        const b = prev.byNode[targetNodeId] ?? createEmptyTerminalBucket();
        const actualSize =
          bgSize && bgSize.cols > 0 && bgSize.rows > 0
            ? { cols: bgSize.cols, rows: bgSize.rows }
            : undefined;
        const watchedTaskIds = { ...b.watchedTaskIds };
        if (bgEnded) delete watchedTaskIds[taskId];
        const offset = outputOffsets.get(taskKey)?.toString() ?? b.latestOffsets[taskId];
        const patchTask = (task: BackgroundTaskSummary__Output): BackgroundTaskSummary__Output => {
          if (bgMissing && isTaskStatusTerminal(task.status)) return task;
          const shouldApplyStatus = Boolean(
            bgState && bgStatus && bgStatus !== 'TASK_STATUS_UNSPECIFIED',
          );
          const nextExitCode = bgMissing ? -1 : bgState?.exitCode;
          const nextHasExitCode = shouldApplyStatus
            ? bgStatus === 'TASK_STATUS_EXITED' || task.hasExitCode
            : task.hasExitCode;
          const nextCapabilities: TaskCapabilities__Output | null =
            shouldApplyStatus && bgEnded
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
            ...(bgOwner ? { viewportOwnerClientId: bgOwner.ownerClientId } : {}),
            ...(shouldApplyStatus
              ? {
                  status: bgStatus!,
                  exitCode: nextExitCode ?? task.exitCode,
                  hasExitCode: nextHasExitCode,
                  capabilities: nextCapabilities,
                }
              : {}),
          };
        };
        return {
          byNode: {
            ...prev.byNode,
            [targetNodeId]: {
              ...b,
              latestOffsets: offset ? { ...b.latestOffsets, [taskId]: offset } : b.latestOffsets,
              watchedTaskIds: bgEnded ? watchedTaskIds : b.watchedTaskIds,
              viewportOwners: bgOwner
                ? { ...b.viewportOwners, [taskId]: bgOwner.ownerClientId }
                : b.viewportOwners,
              taskSizes: actualSize ? { ...b.taskSizes, [taskId]: actualSize } : b.taskSizes,
              tasks: b.tasks.map((task) => (task.taskId === taskId ? patchTask(task) : task)),
              sessionTasksBySessionId: mapTaskInSessionBuckets(
                b.sessionTasksBySessionId,
                taskId,
                patchTask,
              ),
            },
          },
        };
      });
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
    const rawNode = (nodeId ?? '').trim();
    const targetNodeId =
      rawNode && rawNode !== 'default' ? rawNode : resolveTerminalNodeId(get().activeNodeId);
    const taskKey = makeTerminalTaskKey(targetNodeId, trimmed);
    clearWatch(taskKey);
    if (targetNodeId !== 'default') clearWatch(makeTerminalTaskKey('default', trimmed));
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
    if (isSameTerminalNode(get().activeNodeId, targetNodeId) || !rawNode) {
      set((prev) => {
        if (!prev.watchedTaskIds[trimmed]) return prev;
        const watchedTaskIds = { ...prev.watchedTaskIds };
        delete watchedTaskIds[trimmed];
        return { watchedTaskIds };
      });
    }
  },

  ensureWatchTask: async (taskId, nodeId) => {
    const rawNode = (nodeId ?? '').trim();
    const targetNodeId =
      rawNode && rawNode !== 'default' ? rawNode : resolveTerminalNodeId(get().activeNodeId);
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
      const currentKey = makeTerminalTaskKey(watch.nodeId, watch.taskId);
      if (watches.get(currentKey) !== watch || watch.phase !== 'subscribing') return;
      clearWatch(currentKey);
      if (isSameTerminalNode(get().activeNodeId, watch.nodeId)) {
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
      const liveKey = makeTerminalTaskKey(watch.nodeId, watch.taskId);
      if (watches.get(liveKey) !== watch) return;
      clearTimeout(watch.attachTimer);
      watch.attachTimer = undefined;
      watch.phase = 'connected';
      watch.lastActivity = Date.now();
      if (isSameTerminalNode(get().activeNodeId, watch.nodeId)) {
        set((prev) => ({
          watchedTaskIds: { ...prev.watchedTaskIds, [taskId]: true },
        }));
      }
      watch.timer = setInterval(() => {
        const state = get();
        const taskBucket = isSameTerminalNode(state.activeNodeId, watch.nodeId)
          ? state
          : state.byNode[watch.nodeId];
        const latestTask = taskBucket ? findTaskAcrossBuckets(taskBucket, watch.taskId) : undefined;
        if (latestTask && isTaskStatusTerminal(latestTask.status)) {
          void get().releaseWatchTask(watch.taskId, watch.nodeId);
          return;
        }
        if (Date.now() - watch.lastActivity < 60_000) return;
        const currentKey = makeTerminalTaskKey(watch.nodeId, watch.taskId);
        if (watches.get(currentKey) !== watch) {
          clearInterval(watch.timer);
          return;
        }
        clearWatch(currentKey);
        void get().ensureWatchTask(watch.taskId, watch.nodeId);
      }, 15_000);
    } catch (error) {
      const errKey = makeTerminalTaskKey(watch.nodeId, watch.taskId);
      if (watches.get(errKey) !== watch) return;
      clearWatch(errKey);
      if (isMissingTask(error)) {
        get().applyBackgroundFrame({
          nodeId: watch.nodeId,
          taskId,
          offset: afterOffset,
          timestampUnixMs: String(Date.now()),
          event: 'taskStateChanged',
          taskStateChanged: { status: 'TASK_STATUS_FAILED', exitCode: -1, message: 'NOT_FOUND' },
        });
      } else if (isSameTerminalNode(get().activeNodeId, watch.nodeId)) {
        set((prev) => {
          const next = { ...prev.watchedTaskIds };
          delete next[taskId];
          return { watchedTaskIds: next };
        });
      }
    }
  },

  releaseWatchTask: async (taskId, nodeId) => {
    if (!taskId) return;
    const rawNode = (nodeId ?? '').trim();
    const resolvedNodeId = resolveTerminalNodeId(get().activeNodeId);
    if (rawNode === 'default') {
      const defaultKey = makeTerminalTaskKey('default', taskId);
      if (!watches.has(defaultKey)) return;
      clearWatch(defaultKey);
      const hasConcreteWatch =
        resolvedNodeId !== 'default' && watches.has(makeTerminalTaskKey(resolvedNodeId, taskId));
      if (hasConcreteWatch) return;
      if (isSameTerminalNode(get().activeNodeId, resolvedNodeId)) {
        set((prev) => {
          const next = { ...prev.watchedTaskIds };
          delete next[taskId];
          const offset = outputOffsets.get(defaultKey)?.toString();
          return {
            watchedTaskIds: next,
            latestOffsets: offset ? { ...prev.latestOffsets, [taskId]: offset } : prev.latestOffsets,
          };
        });
      }
      const unwatch = getScopedTerminalClient(resolvedNodeId).unwatchBackground;
      if (typeof unwatch === 'function') {
        await unwatch(taskId).catch(() => {});
      }
      return;
    }

    const targetNodeId = rawNode || resolvedNodeId;
    const taskKey = makeTerminalTaskKey(targetNodeId, taskId);
    const defaultKey = makeTerminalTaskKey('default', taskId);
    const hadTarget = watches.has(taskKey);
    const hadDefault = targetNodeId !== 'default' && watches.has(defaultKey);
    if (!hadTarget && !hadDefault) return;
    if (hadTarget) clearWatch(taskKey);
    if (hadDefault) clearWatch(defaultKey);
    if (isSameTerminalNode(get().activeNodeId, targetNodeId)) {
      set((prev) => {
        const next = { ...prev.watchedTaskIds };
        delete next[taskId];
        const offset = (outputOffsets.get(taskKey) ?? outputOffsets.get(defaultKey))?.toString();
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

  subscribeTaskOutput: (taskId, listener, replay = true, nodeId) => {
    const effectiveNodeId = resolveTerminalNodeId(nodeId ?? get().activeNodeId);
    const taskKey = makeTerminalTaskKey(effectiveNodeId, taskId);
    const bucket = ptyOutputListeners.get(taskKey) ?? new Set<PtyOutputListener>();
    ptyOutputListeners.set(taskKey, bucket);
    bucket.add(listener);
    if (replay) {
      let frames = outputBuffers.get(taskKey)?.frames;
      if (!frames || frames.length === 0) {
        if (effectiveNodeId !== 'default') {
          frames = outputBuffers.get(makeTerminalTaskKey('default', taskId))?.frames;
        } else {
          // 节点焦点尚未落位但主进程已带真实 nodeId 推来首帧时，若仅命中唯一真实节点缓冲桶则安全回放，杜绝首帧永久丢失。
          const suffix = `::${taskId}`;
          let singleMatch: BufferedOutput['frames'] | undefined;
          let matchCount = 0;
          for (const [key, buf] of outputBuffers.entries()) {
            if (!key.endsWith(suffix) || key === taskKey || buf.frames.length === 0) continue;
            singleMatch = buf.frames;
            matchCount += 1;
            if (matchCount > 1) break;
          }
          if (matchCount === 1) {
            frames = singleMatch;
          }
        }
      }
      for (const frame of frames ?? []) listener(frame.data, frame.offset);
    }
    return () => {
      const currentBucket = ptyOutputListeners.get(taskKey);
      if (currentBucket) {
        currentBucket.delete(listener);
        if (!currentBucket.size) ptyOutputListeners.delete(taskKey);
      }
      if (effectiveNodeId === 'default' || currentBucket !== bucket) {
        bucket.delete(listener);
        const suffix = `::${taskId}`;
        for (const [candidateKey, set] of [...ptyOutputListeners.entries()]) {
          if (candidateKey !== taskKey && candidateKey.endsWith(suffix) && set.has(listener)) {
            set.delete(listener);
            if (!set.size) ptyOutputListeners.delete(candidateKey);
          }
        }
      }
    };
  },

  setAgentInputUnlocked: (taskId, unlocked, explicitNodeId) => {
    const rawNode = (explicitNodeId ?? '').trim();
    const targetNodeId =
      rawNode && rawNode !== 'default' ? rawNode : resolveTerminalNodeId(get().activeNodeId);
    set((prev) =>
      applyTerminalNodePatch(prev, targetNodeId, (bucket) => ({
        unlockedAgentTaskIds: { ...bucket.unlockedAgentTaskIds, [taskId]: unlocked },
      })),
    );
  },

  toggleScrollPaused: (taskId, explicitNodeId) => {
    const rawNode = (explicitNodeId ?? '').trim();
    const targetNodeId =
      rawNode && rawNode !== 'default' ? rawNode : resolveTerminalNodeId(get().activeNodeId);
    set((prev) =>
      applyTerminalNodePatch(prev, targetNodeId, (bucket) => ({
        scrollPausedTaskIds: {
          ...bucket.scrollPausedTaskIds,
          [taskId]: !bucket.scrollPausedTaskIds[taskId],
        },
      })),
    );
  },

  setSearchOpen: (taskId, open, explicitNodeId) => {
    const rawNode = (explicitNodeId ?? '').trim();
    const targetNodeId =
      rawNode && rawNode !== 'default' ? rawNode : resolveTerminalNodeId(get().activeNodeId);
    set((prev) =>
      applyTerminalNodePatch(prev, targetNodeId, (bucket) => ({
        searchOpenByTaskId: { ...bucket.searchOpenByTaskId, [taskId]: open },
      })),
    );
  },

  projectNode: (nodeId) => {
    const nextNode = nodeId.trim() || 'default';
    if (get().activeNodeId === 'default' && nextNode !== 'default') {
      migrateDefaultNodeRuntimeState(nextNode);
    }
    set((prev) => {
      if (prev.activeNodeId === nextNode) return prev;
      const savedPrev = snapshotTerminalBucket(prev);
      if (prev.activeNodeId === 'default' && nextNode !== 'default') {
        const defaultHydrated = prev.byNode.default
          ? mergeTerminalBuckets(prev.byNode.default, savedPrev)
          : savedPrev;
        const existingTarget = prev.byNode[nextNode];
        const mergedTarget = existingTarget
          ? mergeTerminalBuckets(defaultHydrated, existingTarget)
          : defaultHydrated;
        const nextByNode = { ...prev.byNode };
        delete nextByNode.default;
        nextByNode[nextNode] = mergedTarget;
        return {
          activeNodeId: nextNode,
          byNode: nextByNode,
          ...mergedTarget,
        };
      }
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
    for (const key of [...lastMutationSeqByTaskKey.keys()]) {
      if (key.startsWith(prefix)) lastMutationSeqByTaskKey.delete(key);
    }
    for (const key of [...recentlyDeletedTaskExpiry.keys()]) {
      if (key.startsWith(prefix)) recentlyDeletedTaskExpiry.delete(key);
    }
    sessionFetchGenByNode.delete(clean);
    activeSessionTasksFetchGenByNode.delete(clean);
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
    workspaceFetchGen++;
    sessionFetchGenByNode.clear();
    activeSessionTasksFetchGenByNode.clear();
    lastMutationSeqByTaskKey.clear();
    recentlyDeletedTaskExpiry.clear();
    for (const watch of [...watches.values()]) {
      void get().releaseWatchTask(watch.taskId, watch.nodeId);
    }
    outputOffsets.clear();
    outputBuffers.clear();
    ptyOutputListeners.clear();
    set({
      activeNodeId: 'default',
      byNode: {},
      inlineQuickShellByBlockKey: {},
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
let workspaceFetchGen = 0;
let localTaskMutationSeq = 0;
const sessionFetchGenByNode = new Map<string, number>();
const activeSessionTasksFetchGenByNode = new Map<string, number>();
const lastMutationSeqByTaskKey = new Map<string, number>();
const DELETED_TASK_TOMBSTONE_TTL_MS = 5_000;
const recentlyDeletedTaskExpiry = new Map<string, number>();

function markTaskRecentlyDeleted(nodeId: string, taskId: string): void {
  if (!taskId) return;
  const expiresAt = Date.now() + DELETED_TASK_TOMBSTONE_TTL_MS;
  recentlyDeletedTaskExpiry.set(makeTerminalTaskKey(nodeId, taskId), expiresAt);
  if (nodeId !== 'default') {
    recentlyDeletedTaskExpiry.set(makeTerminalTaskKey('default', taskId), expiresAt);
  }
}

function clearTaskRecentlyDeleted(nodeId: string, taskId: string): void {
  if (!taskId) return;
  recentlyDeletedTaskExpiry.delete(makeTerminalTaskKey(nodeId, taskId));
  recentlyDeletedTaskExpiry.delete(makeTerminalTaskKey('default', taskId));
}

function isTaskRecentlyDeleted(nodeId: string, taskId: string): boolean {
  if (!taskId || recentlyDeletedTaskExpiry.size === 0) return false;
  const now = Date.now();
  const checkKey = (key: string): boolean => {
    const expiry = recentlyDeletedTaskExpiry.get(key);
    if (expiry === undefined) return false;
    if (expiry <= now) {
      recentlyDeletedTaskExpiry.delete(key);
      return false;
    }
    return true;
  };
  if (checkKey(makeTerminalTaskKey(nodeId, taskId))) return true;
  if (nodeId !== 'default' && checkKey(makeTerminalTaskKey('default', taskId))) return true;
  return false;
}

function recordTaskMutationSeq(nodeId: string, taskId: string): number {
  const next = ++localTaskMutationSeq;
  if (taskId) {
    lastMutationSeqByTaskKey.set(makeTerminalTaskKey(nodeId, taskId), next);
  }
  return next;
}

function getTaskMutationSeq(nodeId: string, taskId: string): number {
  const own = lastMutationSeqByTaskKey.get(makeTerminalTaskKey(nodeId, taskId)) ?? 0;
  if (nodeId !== 'default') {
    const def = lastMutationSeqByTaskKey.get(makeTerminalTaskKey('default', taskId)) ?? 0;
    return Math.max(own, def);
  }
  return own;
}

function isNoticeShellTask(task: BackgroundTaskSummary__Output): boolean {
  return (
    task.category === 'TASK_CATEGORY_UNSPECIFIED' &&
    !task.command &&
    !task.scheduleMeta &&
    task.updatedUnixMs === '0'
  );
}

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
    if (!prev) {
      byId.set(task.taskId, task);
      continue;
    }
    const prevShell = isNoticeShellTask(prev);
    const nextShell = isNoticeShellTask(task);
    if (nextShell && !prevShell) {
      // 保留富字段任务元数据，仅在轻量 Notice 壳携带明确终态时同步状态。
      if (isTaskStatusTerminal(task.status) && !isTaskStatusTerminal(prev.status)) {
        byId.set(task.taskId, {
          ...prev,
          status: task.status,
          title: task.title || prev.title,
          workspaceRoot: task.workspaceRoot || prev.workspaceRoot,
        });
      }
      continue;
    }
    if (prevShell && !nextShell) {
      byId.set(task.taskId, {
        ...task,
        status:
          isTaskStatusTerminal(prev.status) && !isTaskStatusTerminal(task.status)
            ? prev.status
            : task.status,
      });
      continue;
    }
    if (parseOffsetBigInt(task.updatedUnixMs) >= parseOffsetBigInt(prev.updatedUnixMs)) {
      byId.set(task.taskId, {
        ...prev,
        ...task,
        command: task.command || prev.command,
        title: task.title || prev.title,
        workspaceRoot: task.workspaceRoot || prev.workspaceRoot,
        category:
          task.category !== 'TASK_CATEGORY_UNSPECIFIED' ? task.category : prev.category,
        scheduleMeta: task.scheduleMeta ?? prev.scheduleMeta,
      });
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

/** 首次由占位 `'default'` 落位至真实节点时，原地迁移 `default::*` 监听、偏移与回放缓冲，防止定时重连泄漏或首帧丢失。 */
function migrateDefaultNodeRuntimeState(nextNode: string): void {
  const prefix = 'default::';
  for (const [key, watch] of [...watches.entries()]) {
    if (!key.startsWith(prefix)) continue;
    const targetKey = makeTerminalTaskKey(nextNode, watch.taskId);
    if (watches.has(targetKey)) {
      clearWatch(key);
      continue;
    }
    watches.delete(key);
    watch.nodeId = nextNode;
    watches.set(targetKey, watch);
  }
  for (const [key, offset] of [...outputOffsets.entries()]) {
    if (!key.startsWith(prefix)) continue;
    const taskId = key.slice(prefix.length);
    const targetKey = makeTerminalTaskKey(nextNode, taskId);
    const existing = outputOffsets.get(targetKey) ?? 0n;
    if (offset > existing) outputOffsets.set(targetKey, offset);
    outputOffsets.delete(key);
  }
  for (const [key, buf] of [...outputBuffers.entries()]) {
    if (!key.startsWith(prefix)) continue;
    const taskId = key.slice(prefix.length);
    const targetKey = makeTerminalTaskKey(nextNode, taskId);
    const existing = outputBuffers.get(targetKey);
    if (!existing) {
      outputBuffers.set(targetKey, buf);
    } else {
      const seenOffsets = new Set(existing.frames.map((f) => f.offset));
      const merged = [...existing.frames];
      for (const frame of buf.frames) {
        if (!seenOffsets.has(frame.offset)) {
          seenOffsets.add(frame.offset);
          merged.push(frame);
        }
      }
      merged.sort((a, b) => a.offset - b.offset);
      let totalBytes = merged.reduce((sum, f) => sum + f.data.byteLength, 0);
      while (totalBytes > OUTPUT_BUFFER_BYTES || merged.length > OUTPUT_BUFFER_FRAMES) {
        totalBytes -= merged.shift()!.data.byteLength;
      }
      outputBuffers.set(targetKey, { bytes: totalBytes, frames: merged });
    }
    outputBuffers.delete(key);
  }
  for (const [key, defaultListeners] of [...ptyOutputListeners.entries()]) {
    if (!key.startsWith(prefix)) continue;
    const taskId = key.slice(prefix.length);
    const targetKey = makeTerminalTaskKey(nextNode, taskId);
    const existingListeners = ptyOutputListeners.get(targetKey);
    if (!existingListeners) {
      ptyOutputListeners.set(targetKey, defaultListeners);
    } else {
      for (const listener of defaultListeners) {
        existingListeners.add(listener);
      }
    }
    ptyOutputListeners.delete(key);
  }
  for (const [key, seq] of [...lastMutationSeqByTaskKey.entries()]) {
    if (!key.startsWith(prefix)) continue;
    const taskId = key.slice(prefix.length);
    const targetKey = makeTerminalTaskKey(nextNode, taskId);
    const existingSeq = lastMutationSeqByTaskKey.get(targetKey) ?? 0;
    if (seq > existingSeq) lastMutationSeqByTaskKey.set(targetKey, seq);
    lastMutationSeqByTaskKey.delete(key);
  }
}

function prevOffsetDiffers(prev: string | undefined, next: string): boolean {
  return prev !== next;
}

function readTerminalNodeBucket(
  state: TerminalStoreState,
  targetNodeId: string,
): TerminalNodeBucket {
  if (isSameTerminalNode(state.activeNodeId, targetNodeId)) {
    return snapshotTerminalBucket(state);
  }
  return state.byNode[targetNodeId] ?? createEmptyTerminalBucket();
}

function applyTerminalNodePatch(
  prev: TerminalStoreState,
  targetNodeId: string,
  updater: (bucket: TerminalNodeBucket) => Partial<TerminalNodeBucket>,
): Partial<TerminalStoreState> {
  if (isSameTerminalNode(prev.activeNodeId, targetNodeId)) {
    const base = snapshotTerminalBucket(prev);
    const patch = updater(base);
    if (Object.keys(patch).length === 0) return {};
    return patch;
  }
  const base = prev.byNode[targetNodeId] ?? createEmptyTerminalBucket();
  const patch = updater(base);
  if (Object.keys(patch).length === 0) return {};
  return {
    byNode: {
      ...prev.byNode,
      [targetNodeId]: {
        ...base,
        ...patch,
      },
    },
  };
}

function upsertNormalizedTaskIntoBucket(
  bucket: TerminalNodeBucket,
  normalized: BackgroundTaskSummary__Output,
): Partial<TerminalNodeBucket> {
  const meta = syncTaskMetaMaps(bucket, [normalized]);
  const watchedTaskIds = pruneTerminalWatches(bucket.watchedTaskIds, [normalized]);
  const isWorkspaceScoped =
    normalized.scope === 'TASK_SCOPE_WORKSPACE' || !normalized.sessionId;
  if (isWorkspaceScoped) {
    return {
      tasks: upsertTaskInList(bucket.tasks, normalized),
      ...meta,
      ...(watchedTaskIds ? { watchedTaskIds } : {}),
    };
  }
  const sid = normalized.sessionId;
  const prevSessionList = bucket.sessionTasksBySessionId[sid] ?? [];
  const nextSessionList = upsertTaskInList(prevSessionList, normalized);
  const hasLegacyCopy = bucket.tasks.some((item) => item.taskId === normalized.taskId);
  return {
    ...(hasLegacyCopy ? { tasks: upsertTaskInList(bucket.tasks, normalized) } : {}),
    sessionTasksBySessionId: {
      ...bucket.sessionTasksBySessionId,
      [sid]: nextSessionList,
    },
    ...meta,
    ...(watchedTaskIds ? { watchedTaskIds } : {}),
  };
}

function removeTaskFromTerminalBucket(
  bucket: TerminalNodeBucket,
  taskId: string,
): TerminalNodeBucket {
  const deletedTask = findTaskAcrossBuckets(bucket, taskId);
  const nextTasks = bucket.tasks.filter((task) => task.taskId !== taskId);
  const nextSessionBuckets: Record<string, BackgroundTaskSummary__Output[]> = {};
  for (const [sid, list] of Object.entries(bucket.sessionTasksBySessionId)) {
    nextSessionBuckets[sid] = list.filter((task) => task.taskId !== taskId);
  }
  const nextHistory = { ...bucket.historyByTaskId };
  delete nextHistory[taskId];
  const nextTimeline = { ...bucket.timelineEventsByTaskId };
  delete nextTimeline[taskId];
  const nextWatched = { ...bucket.watchedTaskIds };
  delete nextWatched[taskId];
  const nextOffsets = { ...bucket.latestOffsets };
  delete nextOffsets[taskId];
  const nextOwners = { ...bucket.viewportOwners };
  delete nextOwners[taskId];
  const nextSizes = { ...bucket.taskSizes };
  delete nextSizes[taskId];
  const nextUrls = { ...bucket.detectedLocalUrls };
  delete nextUrls[taskId];
  const nextUnlocked = { ...bucket.unlockedAgentTaskIds };
  delete nextUnlocked[taskId];
  const nextPaused = { ...bucket.scrollPausedTaskIds };
  delete nextPaused[taskId];
  const nextSearch = { ...bucket.searchOpenByTaskId };
  delete nextSearch[taskId];

  let nextActiveTaskId = bucket.activeTaskId;
  if (bucket.activeTaskId === taskId) {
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
}

function mergeTerminalBuckets(
  base: TerminalNodeBucket,
  incoming: TerminalNodeBucket,
): TerminalNodeBucket {
  const mergedTasks = dedupeTaskList([...base.tasks, ...incoming.tasks]);
  const mergedSessionTasks: Record<string, BackgroundTaskSummary__Output[]> = {
    ...base.sessionTasksBySessionId,
  };
  for (const [sid, list] of Object.entries(incoming.sessionTasksBySessionId)) {
    const existing = mergedSessionTasks[sid];
    mergedSessionTasks[sid] = existing ? dedupeTaskList([...existing, ...list]) : [...list];
  }

  const mergedHistory: Record<string, TaskHistoryState> = { ...base.historyByTaskId };
  for (const [tid, entry] of Object.entries(incoming.historyByTaskId)) {
    const prevEntry = mergedHistory[tid];
    if (
      !prevEntry ||
      entry.version > prevEntry.version ||
      (entry.loaded && !prevEntry.loaded)
    ) {
      mergedHistory[tid] = entry;
    }
  }

  const mergedTimeline: Record<string, TaskTimelineEvent__Output[]> = {
    ...base.timelineEventsByTaskId,
  };
  for (const [tid, events] of Object.entries(incoming.timelineEventsByTaskId)) {
    const prevEvents = mergedTimeline[tid];
    mergedTimeline[tid] = prevEvents ? mergeTimelineEvents(prevEvents, events) : [...events];
  }

  const mergedOffsets: Record<string, string> = { ...base.latestOffsets };
  for (const [tid, offset] of Object.entries(incoming.latestOffsets)) {
    if (
      !(tid in mergedOffsets) ||
      parseOffsetBigInt(offset) >= parseOffsetBigInt(mergedOffsets[tid])
    ) {
      mergedOffsets[tid] = offset;
    }
  }

  const allTasksForPrune = [
    ...mergedTasks,
    ...Object.values(mergedSessionTasks).flat(),
  ];
  const rawWatched = { ...base.watchedTaskIds, ...incoming.watchedTaskIds };
  const prunedWatched = pruneTerminalWatches(rawWatched, allTasksForPrune) ?? rawWatched;

  return {
    tasks: mergedTasks,
    sessionTasksBySessionId: mergedSessionTasks,
    historyByTaskId: mergedHistory,
    timelineEventsByTaskId: mergedTimeline,
    activeTaskId: incoming.activeTaskId ?? base.activeTaskId,
    viewportOwners: { ...base.viewportOwners, ...incoming.viewportOwners },
    taskSizes: { ...base.taskSizes, ...incoming.taskSizes },
    latestOffsets: mergedOffsets,
    detectedLocalUrls: { ...base.detectedLocalUrls, ...incoming.detectedLocalUrls },
    unlockedAgentTaskIds: { ...base.unlockedAgentTaskIds, ...incoming.unlockedAgentTaskIds },
    scrollPausedTaskIds: { ...base.scrollPausedTaskIds, ...incoming.scrollPausedTaskIds },
    watchedTaskIds: prunedWatched,
    searchOpenByTaskId: { ...base.searchOpenByTaskId, ...incoming.searchOpenByTaskId },
  };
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
function ptyOutputSink(
  taskId: string,
  offset: string,
  data: Uint8Array,
  checkpoint?: string,
  extraListenerKeys: readonly string[] = [],
): void {
  if (!data.byteLength || !/^\d+$/.test(offset)) return;
  const end = BigInt(offset);
  const existingOffset = outputOffsets.get(taskId) ?? 0n;
  const checkpointOffset = checkpoint && /^\d+$/.test(checkpoint) ? BigInt(checkpoint) : 0n;
  const previous = existingOffset > checkpointOffset ? existingOffset : checkpointOffset;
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

  const delivered = new Set<PtyOutputListener>();
  for (const listener of ptyOutputListeners.get(taskId) ?? []) {
    delivered.add(listener);
    listener(chunk, numericOffset);
  }
  for (const altKey of extraListenerKeys) {
    for (const listener of ptyOutputListeners.get(altKey) ?? []) {
      if (delivered.has(listener)) continue;
      delivered.add(listener);
      listener(chunk, numericOffset);
    }
  }
}

const ptyOutputListeners = new Map<string, Set<PtyOutputListener>>();

const MIN_DRAWER_HEIGHT = 160; // 终端抽屉允许的最小像素高度
const MAX_DRAWER_HEIGHT = 600; // 终端抽屉允许的最大像素高度
