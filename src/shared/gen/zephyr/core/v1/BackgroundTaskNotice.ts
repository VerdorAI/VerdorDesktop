// Original file: proto/zephyr/core/v1/notice.proto

import type { TaskScope as _zephyr_core_v1_TaskScope, TaskScope__Output as _zephyr_core_v1_TaskScope__Output } from '../../../zephyr/core/v1/TaskScope';
import type { TaskStatus as _zephyr_core_v1_TaskStatus, TaskStatus__Output as _zephyr_core_v1_TaskStatus__Output } from '../../../zephyr/core/v1/TaskStatus';

export interface BackgroundTaskNotice {
  'taskId'?: (string);
  'sessionId'?: (string);
  'workspaceRoot'?: (string);
  'scope'?: (_zephyr_core_v1_TaskScope);
  'status'?: (_zephyr_core_v1_TaskStatus);
  'title'?: (string);
}

export interface BackgroundTaskNotice__Output {
  'taskId': (string);
  'sessionId': (string);
  'workspaceRoot': (string);
  'scope': (_zephyr_core_v1_TaskScope__Output);
  'status': (_zephyr_core_v1_TaskStatus__Output);
  'title': (string);
}
