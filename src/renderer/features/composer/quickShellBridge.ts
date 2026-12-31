/**
 * `[Renderer]` 快捷终端内联抽屉/时间线卡片与输入舱之间的零耦合强类型事件桥（`design/0104`）。
 *
 * @remarks
 * 用于解耦「附带说明追问（向输入舱插入 `{{ref:shell:<task_id>|<label>}}` 原子芯片）」与
 * 「点击溯源卡片/引用芯片平滑定位到原命令卡片」两条跨模块协作路径，在 Electron、Web SPA
 * 与 Vitest jsdom 环境下均可零依赖运行。
 */

// ==============================
// 跨模块协作事件载荷与订阅桥
// ==============================

/** 请求向目标会话输入舱插入快捷终端输出引用芯片的载荷。 */
export interface QuickShellRefInsertPayload {
  /** 目标会话 ID（空串表示当前活跃输入舱）。 */
  readonly sessionId: string;
  /** 关联的快捷终端任务 ID。 */
  readonly taskId: string;
  /** 芯片展示短标签（如命令首行摘要）。 */
  readonly label: string;
}

const insertRefListeners = new Set<(payload: QuickShellRefInsertPayload) => void>();
const jumpTaskListeners = new Set<(taskId: string) => void>();

/**
 * 请求向对应会话输入舱插入 `{{ref:shell:<task_id>|<label>}}` 芯片并聚焦输入编辑器。
 */
export function emitInsertShellRef(payload: QuickShellRefInsertPayload): void {
  for (const listener of insertRefListeners) {
    listener(payload);
  }
}

/**
 * 订阅快捷终端引用芯片插入请求，返回幂等注销函数。
 */
export function subscribeInsertShellRef(
  listener: (payload: QuickShellRefInsertPayload) => void,
): () => void {
  insertRefListeners.add(listener);
  return () => {
    insertRefListeners.delete(listener);
  };
}

/**
 * 请求对话时间线平滑滚动并高亮定位至指定 `taskId` 对应的快捷终端卡片。
 */
export function emitJumpToQuickShellTask(taskId: string): void {
  const trimmed = taskId.trim();
  if (!trimmed) return;
  for (const listener of jumpTaskListeners) {
    listener(trimmed);
  }
}

/**
 * 订阅快捷终端卡片定位跳转请求，返回幂等注销函数。
 */
export function subscribeJumpToQuickShellTask(listener: (taskId: string) => void): () => void {
  jumpTaskListeners.add(listener);
  return () => {
    jumpTaskListeners.delete(listener);
  };
}
