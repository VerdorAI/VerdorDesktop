// Original file: proto/verdor/core/v1/background.proto

import type { TaskStatus as _verdor_core_v1_TaskStatus, TaskStatus__Output as _verdor_core_v1_TaskStatus__Output } from '../../../verdor/core/v1/TaskStatus';

export interface TaskStateChangedEvent {
  'status'?: (_verdor_core_v1_TaskStatus);
  'exitCode'?: (number);
  'message'?: (string);
}

export interface TaskStateChangedEvent__Output {
  'status': (_verdor_core_v1_TaskStatus__Output);
  'exitCode': (number);
  'message': (string);
}
