/**
 * `[Shared]` 后台任务与交互式 PTY 终端领域共享类型。
 *
 * @remarks
 * 本模块仅包含 TypeScript 类型声明与 Proto 输出类型重导出，运行于 `[Shared]` 层，
 * 不引入 Node、Electron 或 DOM 运行时依赖。
 */

import type { BackgroundHeartbeatEvent__Output } from '../gen/verdor/core/v1/BackgroundHeartbeatEvent';
import type { BackgroundTaskSummary__Output } from '../gen/verdor/core/v1/BackgroundTaskSummary';
import type { ControlBackgroundResponse__Output } from '../gen/verdor/core/v1/ControlBackgroundResponse';
import type { PtyResizedEvent__Output } from '../gen/verdor/core/v1/PtyResizedEvent';
import type { TaskScope } from '../gen/verdor/core/v1/TaskScope';
import type { TaskStateChangedEvent__Output } from '../gen/verdor/core/v1/TaskStateChangedEvent';
import type { ViewportOwnerChangedEvent__Output } from '../gen/verdor/core/v1/ViewportOwnerChangedEvent';

// ==============================
// Proto 线缆类型重导出
// ==============================

export type {
  BackgroundHeartbeatEvent__Output,
  BackgroundTaskSummary__Output,
  ControlBackgroundResponse__Output,
  PtyResizedEvent__Output,
  TaskScope,
  TaskStateChangedEvent__Output,
  ViewportOwnerChangedEvent__Output,
};

// ==============================
// 跨进程序列化帧模型
// ==============================

/**
 * 经主进程安全序列化后通过 IPC 推送至渲染进程的后台任务与 PTY 事件帧。
 *
 * @remarks
 * 由主进程 `serializeBackgroundFrame` 从 gRPC `BackgroundServerFrame__Output` 转换而来，
 * 确保 `ptyOutput.data` 为独立切片副本且各可空事件负荷显式归一为 `null`，以通过
 * Electron 结构化克隆（Structured Clone）边界。通过 `event` 字段进行穷尽分支分发。
 */
export interface SerializedBackgroundFrame {
  /** 关联后台任务或交互式 PTY 终端的唯一标识。 */
  taskId: string;
  /** 本帧在任务输出流中的单调递增字节偏移量（`uint64` 十进制字符串）。 */
  offset: string;
  /** 事件产生时的 Unix 毫秒时间戳（`int64` 十进制字符串）。 */
  timestampUnixMs: string;
  /** 标识当前帧携带的事件负荷分支名称。 */
  event?:
    | 'ptyOutput'
    | 'ptyResized'
    | 'taskStateChanged'
    | 'viewportOwnerChanged'
    | 'heartbeat';
  /** PTY 终端原始输出字节分片；非 `ptyOutput` 帧时为 `null`。 */
  ptyOutput?: {
    /** 经拷贝隔离后的终端标准输出/错误字节缓冲区。 */
    data: Uint8Array;
  } | null;
  /** PTY 终端尺寸变更事件载荷；非 `ptyResized` 帧时为 `null`。 */
  ptyResized?: PtyResizedEvent__Output | null;
  /** 后台任务生命周期状态迁移事件载荷；非 `taskStateChanged` 帧时为 `null`。 */
  taskStateChanged?: TaskStateChangedEvent__Output | null;
  /** PTY 终端视口控制权变更事件载荷；非 `viewportOwnerChanged` 帧时为 `null`。 */
  viewportOwnerChanged?: ViewportOwnerChangedEvent__Output | null;
  /** 流保活心跳事件载荷；非 `heartbeat` 帧时为 `null`。 */
  heartbeat?: BackgroundHeartbeatEvent__Output | null;
}
