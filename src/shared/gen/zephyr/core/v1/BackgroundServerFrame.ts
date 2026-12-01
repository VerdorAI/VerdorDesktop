// Original file: proto/zephyr/core/v1/background.proto

import type { PtyOutputEvent as _zephyr_core_v1_PtyOutputEvent, PtyOutputEvent__Output as _zephyr_core_v1_PtyOutputEvent__Output } from '../../../zephyr/core/v1/PtyOutputEvent';
import type { PtyResizedEvent as _zephyr_core_v1_PtyResizedEvent, PtyResizedEvent__Output as _zephyr_core_v1_PtyResizedEvent__Output } from '../../../zephyr/core/v1/PtyResizedEvent';
import type { TaskStateChangedEvent as _zephyr_core_v1_TaskStateChangedEvent, TaskStateChangedEvent__Output as _zephyr_core_v1_TaskStateChangedEvent__Output } from '../../../zephyr/core/v1/TaskStateChangedEvent';
import type { ViewportOwnerChangedEvent as _zephyr_core_v1_ViewportOwnerChangedEvent, ViewportOwnerChangedEvent__Output as _zephyr_core_v1_ViewportOwnerChangedEvent__Output } from '../../../zephyr/core/v1/ViewportOwnerChangedEvent';
import type { BackgroundHeartbeatEvent as _zephyr_core_v1_BackgroundHeartbeatEvent, BackgroundHeartbeatEvent__Output as _zephyr_core_v1_BackgroundHeartbeatEvent__Output } from '../../../zephyr/core/v1/BackgroundHeartbeatEvent';
import type { Long } from '@grpc/proto-loader';

export interface BackgroundServerFrame {
  'taskId'?: (string);
  'offset'?: (number | string | Long);
  'timestampUnixMs'?: (number | string | Long);
  'ptyOutput'?: (_zephyr_core_v1_PtyOutputEvent | null);
  'ptyResized'?: (_zephyr_core_v1_PtyResizedEvent | null);
  'taskStateChanged'?: (_zephyr_core_v1_TaskStateChangedEvent | null);
  'viewportOwnerChanged'?: (_zephyr_core_v1_ViewportOwnerChangedEvent | null);
  'heartbeat'?: (_zephyr_core_v1_BackgroundHeartbeatEvent | null);
  'event'?: "ptyOutput"|"ptyResized"|"taskStateChanged"|"viewportOwnerChanged"|"heartbeat";
}

export interface BackgroundServerFrame__Output {
  'taskId': (string);
  'offset': (string);
  'timestampUnixMs': (string);
  'ptyOutput'?: (_zephyr_core_v1_PtyOutputEvent__Output | null);
  'ptyResized'?: (_zephyr_core_v1_PtyResizedEvent__Output | null);
  'taskStateChanged'?: (_zephyr_core_v1_TaskStateChangedEvent__Output | null);
  'viewportOwnerChanged'?: (_zephyr_core_v1_ViewportOwnerChangedEvent__Output | null);
  'heartbeat'?: (_zephyr_core_v1_BackgroundHeartbeatEvent__Output | null);
  'event'?: "ptyOutput"|"ptyResized"|"taskStateChanged"|"viewportOwnerChanged"|"heartbeat";
}
