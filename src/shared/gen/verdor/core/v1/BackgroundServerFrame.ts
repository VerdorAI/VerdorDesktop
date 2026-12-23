// Original file: proto/verdor/core/v1/background.proto

import type { PtyOutputEvent as _verdor_core_v1_PtyOutputEvent, PtyOutputEvent__Output as _verdor_core_v1_PtyOutputEvent__Output } from '../../../verdor/core/v1/PtyOutputEvent';
import type { PtyResizedEvent as _verdor_core_v1_PtyResizedEvent, PtyResizedEvent__Output as _verdor_core_v1_PtyResizedEvent__Output } from '../../../verdor/core/v1/PtyResizedEvent';
import type { TaskStateChangedEvent as _verdor_core_v1_TaskStateChangedEvent, TaskStateChangedEvent__Output as _verdor_core_v1_TaskStateChangedEvent__Output } from '../../../verdor/core/v1/TaskStateChangedEvent';
import type { ViewportOwnerChangedEvent as _verdor_core_v1_ViewportOwnerChangedEvent, ViewportOwnerChangedEvent__Output as _verdor_core_v1_ViewportOwnerChangedEvent__Output } from '../../../verdor/core/v1/ViewportOwnerChangedEvent';
import type { BackgroundHeartbeatEvent as _verdor_core_v1_BackgroundHeartbeatEvent, BackgroundHeartbeatEvent__Output as _verdor_core_v1_BackgroundHeartbeatEvent__Output } from '../../../verdor/core/v1/BackgroundHeartbeatEvent';
import type { TaskTimelineEvent as _verdor_core_v1_TaskTimelineEvent, TaskTimelineEvent__Output as _verdor_core_v1_TaskTimelineEvent__Output } from '../../../verdor/core/v1/TaskTimelineEvent';
import type { Long } from '@grpc/proto-loader';

export interface BackgroundServerFrame {
  'taskId'?: (string);
  'offset'?: (number | string | Long);
  'timestampUnixMs'?: (number | string | Long);
  'ptyOutput'?: (_verdor_core_v1_PtyOutputEvent | null);
  'ptyResized'?: (_verdor_core_v1_PtyResizedEvent | null);
  'taskStateChanged'?: (_verdor_core_v1_TaskStateChangedEvent | null);
  'viewportOwnerChanged'?: (_verdor_core_v1_ViewportOwnerChangedEvent | null);
  'heartbeat'?: (_verdor_core_v1_BackgroundHeartbeatEvent | null);
  'taskTimelineEvent'?: (_verdor_core_v1_TaskTimelineEvent | null);
  'event'?: "ptyOutput"|"ptyResized"|"taskStateChanged"|"viewportOwnerChanged"|"heartbeat"|"taskTimelineEvent";
}

export interface BackgroundServerFrame__Output {
  'taskId': (string);
  'offset': (string);
  'timestampUnixMs': (string);
  'ptyOutput'?: (_verdor_core_v1_PtyOutputEvent__Output | null);
  'ptyResized'?: (_verdor_core_v1_PtyResizedEvent__Output | null);
  'taskStateChanged'?: (_verdor_core_v1_TaskStateChangedEvent__Output | null);
  'viewportOwnerChanged'?: (_verdor_core_v1_ViewportOwnerChangedEvent__Output | null);
  'heartbeat'?: (_verdor_core_v1_BackgroundHeartbeatEvent__Output | null);
  'taskTimelineEvent'?: (_verdor_core_v1_TaskTimelineEvent__Output | null);
  'event'?: "ptyOutput"|"ptyResized"|"taskStateChanged"|"viewportOwnerChanged"|"heartbeat"|"taskTimelineEvent";
}
