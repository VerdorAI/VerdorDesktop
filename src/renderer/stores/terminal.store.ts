import { create } from 'zustand';
import type {
  BackgroundTaskSummary__Output,
  ControlBackgroundResponse__Output,
  SerializedBackgroundFrame,
  TaskScope,
} from '@shared/types/index';
import { extractProjectName } from '@/lib/format';
import { getZephyrClient } from '@/platform/runtime';

export interface TerminalStoreState {
  tasks: BackgroundTaskSummary__Output[];
  activeTaskId: string | null;
  drawerOpen: boolean;
  drawerHeight: number;
  viewportOwners: Record<string, string>;
  taskSizes: Record<string, { cols: number; rows: number }>;
  latestOffsets: Record<string, string>;

  refreshTasks: (req?: {
    sessionId?: string;
    workspaceRoot?: string;
    scope?: TaskScope;
  }) => Promise<BackgroundTaskSummary__Output[]>;
  setActiveTask: (taskId: string | null) => void;
  setDrawerOpen: (open: boolean) => void;
  setDrawerHeight: (height: number) => void;
  createUserTerminal: (req: {
    workspaceRoot: string;
    shell?: string;
    cols: number;
    rows: number;
    title?: string;
  }) => Promise<BackgroundTaskSummary__Output>;
  writeInput: (
    taskId: string,
    data: string | Uint8Array,
  ) => Promise<ControlBackgroundResponse__Output>;
  resizeTask: (
    taskId: string,
    cols: number,
    rows: number,
  ) => Promise<ControlBackgroundResponse__Output>;
  claimViewport: (
    taskId: string,
    cols: number,
    rows: number,
  ) => Promise<ControlBackgroundResponse__Output>;
  killTask: (taskId: string, force?: boolean) => Promise<ControlBackgroundResponse__Output>;
  applyBackgroundFrame: (frame: SerializedBackgroundFrame) => void;
  reset: () => void;
}

const MIN_DRAWER_HEIGHT = 160;
const MAX_DRAWER_HEIGHT = 600;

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
      const tasks = await getZephyrClient().listBackgroundTasks(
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
    void getZephyrClient()
      .updatePreferences({ terminalOpen: drawerOpen })
      .catch(() => {});
  },

  setDrawerHeight: (height) => {
    const clamped = Math.max(MIN_DRAWER_HEIGHT, Math.min(MAX_DRAWER_HEIGHT, Math.round(height)));
    set({ drawerHeight: clamped });
    void getZephyrClient()
      .updatePreferences({ terminalHeight: clamped })
      .catch(() => {});
  },

  createUserTerminal: async (req) => {
    const client = getZephyrClient();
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

  writeInput: (taskId, data) => getZephyrClient().writePtyInput(taskId, data),

  resizeTask: (taskId, cols, rows) => getZephyrClient().resizePty(taskId, cols, rows),

  claimViewport: (taskId, cols, rows) => getZephyrClient().claimViewport(taskId, cols, rows),

  killTask: async (taskId, force = false) => {
    const res = await getZephyrClient().killBackgroundTask(taskId, force);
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
