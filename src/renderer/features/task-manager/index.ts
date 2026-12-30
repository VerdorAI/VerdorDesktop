/**
 * `[Renderer]` Verdor 内部原生任务管理器轻壳视图公共出口（零 `@/stores/*` 耦合）。
 *
 * @remarks
 * `WebTaskManagerFloatingPanel` 需从 `./WebTaskManagerFloatingPanel` 显式引入，
 * 避免独立窗口 `plugin-window-host` 通过本聚合入口间接引入主工作台状态仓或重型依赖。
 *
 * @packageDocumentation
 */

export {
  TaskManagerView,
  type TaskManagerTabId,
  type TaskManagerViewProps,
  type TaskManagerWindowChromeProps,
} from './TaskManagerView';
export {
  useTaskManagerStream,
  type TaskManagerStreamState,
  type UseTaskManagerStreamOptions,
} from './useTaskManagerStream';
export {
  buildReadOnlySummaryText,
  DESKTOP_ROLE_I18N_KEY,
  formatBytes,
  formatCpuPercent,
  formatDesktopProcessRole,
  formatDurationSec,
  formatGcPauseNs,
  formatLocalizedAccountLabel,
  formatLocalizedBucketScope,
  formatLocalizedDesktopProcessLabel,
  formatUptimeFromStart,
  getInspectedEntityHistoryKey,
  pushRingValue,
  TASK_MANAGER_HISTORY_CAPACITY,
  type EntityHistorySeries,
  type InspectedEntityTarget,
  type TaskManagerTranslateFn,
} from './formatters';
