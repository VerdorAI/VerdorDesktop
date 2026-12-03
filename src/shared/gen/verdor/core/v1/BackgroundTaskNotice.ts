// Original file: proto/verdor/core/v1/notice.proto

import type { TaskScope as _verdor_core_v1_TaskScope, TaskScope__Output as _verdor_core_v1_TaskScope__Output } from '../../../verdor/core/v1/TaskScope';
import type { TaskStatus as _verdor_core_v1_TaskStatus, TaskStatus__Output as _verdor_core_v1_TaskStatus__Output } from '../../../verdor/core/v1/TaskStatus';

export interface BackgroundTaskNotice {
  'taskId'?: (string);
  'sessionId'?: (string);
  'workspaceRoot'?: (string);
  'scope'?: (_verdor_core_v1_TaskScope);
  'status'?: (_verdor_core_v1_TaskStatus);
  'title'?: (string);
}

export interface BackgroundTaskNotice__Output {
  'taskId': (string);
  'sessionId': (string);
  'workspaceRoot': (string);
  'scope': (_verdor_core_v1_TaskScope__Output);
  'status': (_verdor_core_v1_TaskStatus__Output);
  'title': (string);
}
