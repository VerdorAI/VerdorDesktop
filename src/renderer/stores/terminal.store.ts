/**
 * `[Renderer]` 后台任务（BackgroundTask）列表、交互式 PTY 终端与抽屉状态管理模块。
 *
 * @remarks
 * 管理工作区及会话作用域内的双类后台终端任务、PTY 视口所有权（`viewportOwners`）、
 * 终端尺寸同步以及来自守护进程的增量背景帧应用。
 */

import { create } from 'zustand';
import type {
  BackgroundTaskSummary__Output,
  ControlBackgroundResponse__Output,
  SerializedBackgroundFrame,
  TaskScope,
} from '@shared/types/index';
import { extractProjectName } from '@/lib/format';
import { getVerdorClient } from '@/platform/runtime';
import { useWorkspaceStore } from './workspace.store';

// ==============================
// 导出 Store 契约与实例
// ==============================

/**
 * 终端 PTY 二进制字节输出订阅回调（零 React 重渲染直写 xterm 通道，`design/0012`）。
 */
export type PtyOutputListener = (chunk: Uint8Array, offset: number) => void;

/**
 * 终端与后台任务状态库（{@link useTerminalStore}）的状态字段与操作契约。
 */
export interface TerminalStoreState {
  /** 当前已拉取并同步的后台任务与用户终端列表。 */
  tasks: BackgroundTaskSummary__Output[];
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
  /** 终端中点击过的任务本地预览地址。 */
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
   * 刷新后台任务列表并同步视口归属与最新尺寸。
   *
   * @remarks
   * 若调用发生异常则静默忽略错误并保留并返回当前已缓存的任务列表。
   *
   * @param req - 可选过滤作用域参数；缺省同步全部作用域，以消费 Providers 的后台任务变更通知
   * @returns 刷新后的任务摘要列表
   */
  refreshTasks: (req?: {
    sessionId?: string;
    workspaceRoot?: string;
    scope?: TaskScope;
  }) => Promise<BackgroundTaskSummary__Output[]>;
  /** 切换当前聚焦查看的任务 ID（传 `null` 取消选中）。 */
  setActiveTask: (taskId: string | null) => void;
  /** 设置终端抽屉展开或收起状态，并异步持久化至桌面偏好配置。 */
  setDrawerOpen: (open: boolean) => void;
  /** 设置终端抽屉高度（自动四舍五入并限幅于 `[160, 600]`），同时异步持久化至偏好配置。 */
  setDrawerHeight: (height: number) => void;
  /**
   * 在指定工作区创建新的用户交互式 Shell 终端并自动聚焦展开。
   *
   * @remarks
   * 未指定 `title` 时自动以 `Shell · <项目名>` 命名；创建后立即刷新工作区任务列表并激活该任务。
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
   * 终止指定后台任务或终端进程并刷新任务列表。
   *
   * @param taskId - 目标后台任务 ID
   * @param force - 是否强制发送强杀信号；默认 `false`
   */
  killTask: (taskId: string, force?: boolean) => Promise<ControlBackgroundResponse__Output>;
  /**
   * 消费来自守护进程的增量背景任务帧事件（视口归属变更、尺寸变化、任务状态流转与偏移推进）。
   */
  applyBackgroundFrame: (frame: SerializedBackgroundFrame) => void;
  /** 确保指定后台任务已启动 `WatchBackground`（自动按 `latestOffsets` 断点续传）。 */
  ensureWatchTask: (taskId: string) => Promise<void>;
  /** 释放指定后台任务的 `WatchBackground` 流订阅。 */
  releaseWatchTask: (taskId: string) => Promise<void>;
  /** 注册指定任务的原始字节直写回调，返回幂等注销函数。 */
  subscribeTaskOutput: (taskId: string, listener: PtyOutputListener, replay?: boolean) => () => void;
  /** 切换指定 Agent 后台任务的键盘介入解锁状态。 */
  setAgentInputUnlocked: (taskId: string, unlocked: boolean) => void;
  /** 切换指定终端任务的暂停滚屏标志。 */
  toggleScrollPaused: (taskId: string) => void;
  /** 开关指定终端任务的 `⌘F` 搜索栏状态。 */
  setSearchOpen: (taskId: string, open: boolean) => void;
  /** 清空任务列表、选中态与流式偏移缓存（保留本地抽屉开关与高度偏好）。 */
  reset: () => void;
}

/**
 * 管理工作区后台任务及交互式 PTY 终端的 Zustand Store。
 *
 * @remarks
 * 由 `Providers` 在 `connected` 时触发初始拉取并在收到 `onBackgroundFrame` 或
 * `backgroundTask` 通知时驱动更新；支持在非渲染上下文通过 `useTerminalStore.getState()` 调用。
 */
export const useTerminalStore = create<TerminalStoreState>((set, get) => ({
  tasks: [],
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

  refreshTasks: async (req) => {
    try {
      const query = req ?? { scope: 'TASK_SCOPE_UNSPECIFIED' };
      const revision = taskListRevision;
      const tasks = await getVerdorClient().listBackgroundTasks(query);
      if (revision !== taskListRevision) return get().tasks;
      set((prev) => {
        const matchesQuery = (task: BackgroundTaskSummary__Output) =>
          (!query.scope || query.scope === 'TASK_SCOPE_UNSPECIFIED' || task.scope === query.scope)
          && (!query.sessionId || task.sessionId === query.sessionId)
          && (!query.workspaceRoot || task.workspaceRoot === query.workspaceRoot);
        const received = new Set(tasks.map(({ taskId }) => taskId));
        const nextTasks = prev.tasks.filter((task) => !matchesQuery(task) && !received.has(task.taskId));
        nextTasks.push(...tasks);
        const nextOwners = { ...prev.viewportOwners };
        const nextSizes = { ...prev.taskSizes };
        for (const task of tasks) {
          nextOwners[task.taskId] = task.viewportOwnerClientId;
          if (task.cols > 0 && task.rows > 0) {
            nextSizes[task.taskId] = { cols: task.cols, rows: task.rows };
          }
        }
        return {
          tasks: nextTasks,
          activeTaskId: nextTasks.some((task) => task.taskId === prev.activeTaskId)
            ? prev.activeTaskId : (nextTasks[0]?.taskId ?? null),
          viewportOwners: nextOwners,
          taskSizes: nextSizes,
        };
      });
      return tasks;
    } catch {
      return get().tasks;
    }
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
    const client = getVerdorClient();
    const generation = terminalGeneration;
    const task = await client.createUserTerminal({
      ...req,
      title: req.title ?? `Shell · ${extractProjectName(req.workspaceRoot)}`,
    });
    if (terminalGeneration !== generation) return task;
    useWorkspaceStore.getState().rememberCanonicalRoot(req.workspaceRoot, task.workspaceRoot);
    taskListRevision++;
    set((prev) => ({
      tasks: prev.tasks.some(({ taskId }) => taskId === task.taskId) ? prev.tasks : [...prev.tasks, task],
      activeTaskId: task.taskId,
      drawerOpen: true,
    }));
    return task;
  },

  writeInput: (taskId, data) => getVerdorClient().writePtyInput(taskId, data),

  resizeTask: (taskId, cols, rows) => getVerdorClient().resizePty(taskId, cols, rows),

  claimViewport: async (taskId, cols, rows) => {
    const response = await getVerdorClient().claimViewport(taskId, cols, rows);
    const task = response.task;
    if (response.ok && task) {
      set((prev) => ({
        tasks: prev.tasks.map((current) => current.taskId === taskId ? task : current),
        viewportOwners: { ...prev.viewportOwners, [taskId]: task.viewportOwnerClientId },
        taskSizes: { ...prev.taskSizes, [taskId]: { cols: task.cols, rows: task.rows } },
      }));
    }
    return response;
  },

  killTask: async (taskId, force = false) => {
    const res = await getVerdorClient().killBackgroundTask(taskId, force);
    await get().refreshTasks();
    return res;
  },

  recordLocalUrl: (taskId, url) => {
    if (get().detectedLocalUrls[taskId] === url) return;
    set((prev) => ({ detectedLocalUrls: { ...prev.detectedLocalUrls, [taskId]: url } }));
  },

  applyBackgroundFrame: (frame) => {
    const { taskId } = frame;
    const watch = watches.get(taskId);
    if (watch) watch.lastActivity = Date.now();
    if (frame.event === 'ptyOutput' && frame.ptyOutput?.data) {
      ptyOutputSink(taskId, frame.offset, frame.ptyOutput.data, get().latestOffsets[taskId]);
      return;
    }

    const owner = frame.event === 'viewportOwnerChanged' ? frame.viewportOwnerChanged : undefined;
    const size = frame.event === 'ptyResized' ? frame.ptyResized : owner;
    const state = frame.event === 'taskStateChanged' ? frame.taskStateChanged : undefined;
    if (!owner && !size && !state) {
      if (frame.event === 'heartbeat') {
        const offset = outputOffsets.get(taskId)?.toString();
        if (offset && offset !== get().latestOffsets[taskId]) {
          set((prev) => ({ latestOffsets: { ...prev.latestOffsets, [taskId]: offset } }));
        }
      }
      return;
    }

    const missing = state ? /\bNOT_FOUND\b|\btask.+not found\b/i.test(state.message) : false;
    const status = missing ? 'TASK_STATUS_FAILED' : state?.status;
    const ended = Boolean(status && status !== 'TASK_STATUS_RUNNING' && status !== 'TASK_STATUS_UNSPECIFIED');
    if (ended) clearWatch(taskId);

    set((prev) => {
      const actualSize = size && size.cols > 0 && size.rows > 0 ? { cols: size.cols, rows: size.rows } : undefined;
      const watchedTaskIds = { ...prev.watchedTaskIds };
      if (ended) delete watchedTaskIds[taskId];
      const offset = outputOffsets.get(taskId)?.toString() ?? prev.latestOffsets[taskId];
      return {
        latestOffsets: offset ? { ...prev.latestOffsets, [taskId]: offset } : prev.latestOffsets,
        watchedTaskIds: ended ? watchedTaskIds : prev.watchedTaskIds,
        viewportOwners: owner ? { ...prev.viewportOwners, [taskId]: owner.ownerClientId } : prev.viewportOwners,
        taskSizes: actualSize ? { ...prev.taskSizes, [taskId]: actualSize } : prev.taskSizes,
        tasks: prev.tasks.map((task) => task.taskId === taskId ? {
          ...task,
          ...actualSize,
          ...(owner ? { viewportOwnerClientId: owner.ownerClientId } : {}),
          ...(state && status && status !== 'TASK_STATUS_UNSPECIFIED' ? { status, exitCode: missing ? -1 : state.exitCode } : {}),
        } : task),
      };
    });
  },

  ensureWatchTask: async (taskId) => {
    if (!taskId || watches.has(taskId)) return;
    const afterOffset = outputOffsets.get(taskId)?.toString() ?? get().latestOffsets[taskId] ?? '0';
    // BUG 0110：区分 subscribing 与 connected 阶段，建流前先挂接超时预算防止 watchBackground 挂起永久锁死。
    const watch: BackgroundWatch = { phase: 'subscribing', lastActivity: Date.now() };
    watches.set(taskId, watch);
    watch.attachTimer = setTimeout(() => {
      if (watches.get(taskId) !== watch || watch.phase !== 'subscribing') return;
      clearWatch(taskId);
      set((prev) => {
        if (!prev.watchedTaskIds[taskId]) return prev;
        const next = { ...prev.watchedTaskIds };
        delete next[taskId];
        return { watchedTaskIds: next };
      });
    }, WATCH_ATTACH_TIMEOUT_MS);
    set((prev) => ({
      latestOffsets: { ...prev.latestOffsets, [taskId]: afterOffset },
    }));
    try {
      const result = await getVerdorClient().watchBackground(taskId, afterOffset);
      if (result?.watching === false) throw new Error('未能附着终端');
      if (watches.get(taskId) !== watch) return;
      clearTimeout(watch.attachTimer);
      watch.attachTimer = undefined;
      watch.phase = 'connected';
      watch.lastActivity = Date.now();
      set((prev) => ({
        watchedTaskIds: { ...prev.watchedTaskIds, [taskId]: true },
      }));
      // Daemon 每 25 秒发送心跳。适配器未暴露流结束事件时以静默超时触发断点续传。
      watch.timer = setInterval(() => {
        if (Date.now() - watch.lastActivity < 60_000) return;
        clearWatch(taskId);
        void get().ensureWatchTask(taskId);
      }, 15_000);
    } catch (error) {
      if (watches.get(taskId) !== watch) return;
      clearWatch(taskId);
      if (isMissingTask(error)) {
        get().applyBackgroundFrame({
          taskId, offset: afterOffset, timestampUnixMs: String(Date.now()), event: 'taskStateChanged',
          taskStateChanged: { status: 'TASK_STATUS_FAILED', exitCode: -1, message: 'NOT_FOUND' },
        });
      } else {
        set((prev) => {
          const next = { ...prev.watchedTaskIds };
          delete next[taskId];
          return { watchedTaskIds: next };
        });
      }
    }
  },

  releaseWatchTask: async (taskId) => {
    if (!taskId || !watches.has(taskId)) return;
    clearWatch(taskId);
    set((prev) => {
      const next = { ...prev.watchedTaskIds };
      delete next[taskId];
      const offset = outputOffsets.get(taskId)?.toString();
      return {
        watchedTaskIds: next,
        latestOffsets: offset ? { ...prev.latestOffsets, [taskId]: offset } : prev.latestOffsets,
      };
    });
    await getVerdorClient().unwatchBackground(taskId).catch(() => {});
  },

  subscribeTaskOutput: (taskId, listener, replay = true) => {
    const bucket = ptyOutputListeners.get(taskId) ?? new Set<PtyOutputListener>();
    ptyOutputListeners.set(taskId, bucket);
    bucket.add(listener);
    if (replay) {
      for (const frame of outputBuffers.get(taskId)?.frames ?? []) listener(frame.data, frame.offset);
    }
    return () => {
      if (ptyOutputListeners.get(taskId) !== bucket) return;
      bucket.delete(listener);
      if (!bucket.size) ptyOutputListeners.delete(taskId);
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

  reset: () => {
    terminalGeneration++;
    taskListRevision++;
    for (const taskId of watches.keys()) void get().releaseWatchTask(taskId);
    outputOffsets.clear();
    outputBuffers.clear();
    ptyOutputListeners.clear();
    set({
      tasks: [],
      activeTaskId: null,
      viewportOwners: {},
      taskSizes: {},
      latestOffsets: {},
      detectedLocalUrls: {},
      unlockedAgentTaskIds: {},
      scrollPausedTaskIds: {},
      watchedTaskIds: {},
      searchOpenByTaskId: {},
    });
  },
}));

// ==============================
// 私有布局限幅常量与输出回调注册表
// ==============================

interface BackgroundWatch {
  phase: 'subscribing' | 'connected';
  lastActivity: number;
  attachTimer?: ReturnType<typeof setTimeout>;
  timer?: ReturnType<typeof setInterval>;
}

const WATCH_ATTACH_TIMEOUT_MS = 15_000;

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

function clearWatch(taskId: string): void {
  const existing = watches.get(taskId);
  if (existing) {
    clearTimeout(existing.attachTimer);
    clearInterval(existing.timer);
  }
  watches.delete(taskId);
}

function isMissingTask(error: unknown): boolean {
  if (typeof error === 'object' && error && 'code' in error && (error.code === 'NOT_FOUND' || error.code === 5)) {
    return true;
  }
  return /\bNOT_FOUND\b|\btask.+not found\b/i.test(error instanceof Error ? error.message : String(error));
}

/** 去重重叠字节，并在 React 状态外保留最近的有界回放片段。 */
function ptyOutputSink(taskId: string, offset: string, data: Uint8Array, checkpoint?: string): void {
  if (!data.byteLength || !/^\d+$/.test(offset)) return;
  const end = BigInt(offset);
  const previous = outputOffsets.get(taskId) ?? (checkpoint && /^\d+$/.test(checkpoint) ? BigInt(checkpoint) : 0n);
  if (end <= previous) return;
  const start = end - BigInt(data.byteLength);
  const chunk = start < previous && start >= 0n ? data.subarray(Number(previous - start)) : data;
  outputOffsets.set(taskId, end);

  const buffer = outputBuffers.get(taskId) ?? { bytes: 0, frames: [] };
  const saved = Uint8Array.from(chunk.subarray(Math.max(0, chunk.byteLength - OUTPUT_BUFFER_BYTES)));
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
