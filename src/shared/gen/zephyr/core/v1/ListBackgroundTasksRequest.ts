// Original file: proto/zephyr/core/v1/background.proto

import type { TaskScope as _zephyr_core_v1_TaskScope, TaskScope__Output as _zephyr_core_v1_TaskScope__Output } from '../../../zephyr/core/v1/TaskScope';

export interface ListBackgroundTasksRequest {
  'sessionId'?: (string);
  'workspaceRoot'?: (string);
  'scope'?: (_zephyr_core_v1_TaskScope);
}

export interface ListBackgroundTasksRequest__Output {
  'sessionId': (string);
  'workspaceRoot': (string);
  'scope': (_zephyr_core_v1_TaskScope__Output);
}
