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

// ==============================
// 导出 Store 契约与实例
// ==============================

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

  /**
   * 刷新后台任务列表并同步视口归属与最新尺寸。
   *
   * @remarks
   * 若调用发生异常则静默忽略错误并保留并返回当前已缓存的任务列表。
   *
   * @param req - 可选过滤作用域参数；缺省按工作区作用域 `'TASK_SCOPE_WORKSPACE'` 查询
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

  refreshTasks: async (req) => {
    try {
      const tasks = await getVerdorClient().listBackgroundTasks(
        req ?? { scope: 'TASK_SCOPE_WORKSPACE' },
      );
      set((prev) => {
        const nextOwners: Record<string, string> = { ...prev.viewportOwners };
        const nextSizes: Record<string, { cols: number; rows: number }> = { ...prev.taskSizes };
        for (const task of tasks) {
          if (task.viewportOwnerClientId) {
            nextOwners[task.taskId] = task.viewportOwnerClientId;
          }
          if (task.cols > 0 && task.rows > 0) {
            nextSizes[task.taskId] = { cols: task.cols, rows: task.rows };
          }
        }
        const activeTaskId =
          prev.activeTaskId && tasks.some((t) => t.taskId === prev.activeTaskId)
            ? prev.activeTaskId
            : (tasks[0]?.taskId ?? null);

        return {
          tasks,
          activeTaskId,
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
    const task = await client.createUserTerminal({
      ...req,
      title: req.title ?? `Shell · ${extractProjectName(req.workspaceRoot)}`,
    });
    await get().refreshTasks({
      workspaceRoot: req.workspaceRoot,
      scope: 'TASK_SCOPE_WORKSPACE',
    });
    set({ activeTaskId: task.taskId, drawerOpen: true });
    return task;
  },

  writeInput: (taskId, data) => getVerdorClient().writePtyInput(taskId, data),

  resizeTask: (taskId, cols, rows) => getVerdorClient().resizePty(taskId, cols, rows),

  claimViewport: (taskId, cols, rows) => getVerdorClient().claimViewport(taskId, cols, rows),

  killTask: async (taskId, force = false) => {
    const res = await getVerdorClient().killBackgroundTask(taskId, force);
    await get().refreshTasks();
    return res;
  },

  applyBackgroundFrame: (frame) => {
    set((prev) => {
      const nextOffsets = {
        ...prev.latestOffsets,
        [frame.taskId]: frame.offset,
      };

      if (frame.event === 'viewportOwnerChanged' && frame.viewportOwnerChanged) {
        const owner = frame.viewportOwnerChanged.ownerClientId;
        return {
          latestOffsets: nextOffsets,
          viewportOwners: {
            ...prev.viewportOwners,
            [frame.taskId]: owner,
          },
          tasks: prev.tasks.map((task) =>
            task.taskId === frame.taskId
              ? { ...task, viewportOwnerClientId: owner }
              : task,
          ),
        };
      }

      if (frame.event === 'ptyResized' && frame.ptyResized) {
        const { cols, rows } = frame.ptyResized;
        return {
          latestOffsets: nextOffsets,
          taskSizes: {
            ...prev.taskSizes,
            [frame.taskId]: { cols, rows },
          },
          tasks: prev.tasks.map((task) =>
            task.taskId === frame.taskId ? { ...task, cols, rows } : task,
          ),
        };
      }

      if (frame.event === 'taskStateChanged' && frame.taskStateChanged) {
        const { status, exitCode } = frame.taskStateChanged;
        return {
          latestOffsets: nextOffsets,
          tasks: prev.tasks.map((task) =>
            task.taskId === frame.taskId ? { ...task, status, exitCode } : task,
          ),
        };
      }

      return { latestOffsets: nextOffsets };
    });
  },

  reset: () => {
    set({
      tasks: [],
      activeTaskId: null,
      viewportOwners: {},
      taskSizes: {},
      latestOffsets: {},
    });
  },
}));

// ==============================
// 私有布局限幅常量
// ==============================

const MIN_DRAWER_HEIGHT = 160; // 终端抽屉允许的最小像素高度
const MAX_DRAWER_HEIGHT = 600; // 终端抽屉允许的最大像素高度
