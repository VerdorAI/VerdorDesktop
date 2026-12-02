import type { BackgroundHeartbeatEvent__Output } from '../gen/zephyr/core/v1/BackgroundHeartbeatEvent';
import type { BackgroundTaskSummary__Output } from '../gen/zephyr/core/v1/BackgroundTaskSummary';
import type { ControlBackgroundResponse__Output } from '../gen/zephyr/core/v1/ControlBackgroundResponse';
import type { PtyResizedEvent__Output } from '../gen/zephyr/core/v1/PtyResizedEvent';
import type { TaskScope } from '../gen/zephyr/core/v1/TaskScope';
import type { TaskStateChangedEvent__Output } from '../gen/zephyr/core/v1/TaskStateChangedEvent';
import type { ViewportOwnerChangedEvent__Output } from '../gen/zephyr/core/v1/ViewportOwnerChangedEvent';

export type {
  BackgroundHeartbeatEvent__Output,
  BackgroundTaskSummary__Output,
  ControlBackgroundResponse__Output,
  PtyResizedEvent__Output,
  TaskScope,
  TaskStateChangedEvent__Output,
  ViewportOwnerChangedEvent__Output,
};

export interface SerializedBackgroundFrame {
  taskId: string;
  offset: string;
  timestampUnixMs: string;
  event?:
    | 'ptyOutput'
    | 'ptyResized'
    | 'taskStateChanged'
    | 'viewportOwnerChanged'
    | 'heartbeat';
  ptyOutput?: { data: Uint8Array } | null;
  ptyResized?: PtyResizedEvent__Output | null;
  taskStateChanged?: TaskStateChangedEvent__Output | null;
  viewportOwnerChanged?: ViewportOwnerChangedEvent__Output | null;
  heartbeat?: BackgroundHeartbeatEvent__Output | null;
}
