// Original file: proto/zephyr/core/v1/background.proto

import type { TaskStatus as _zephyr_core_v1_TaskStatus, TaskStatus__Output as _zephyr_core_v1_TaskStatus__Output } from '../../../zephyr/core/v1/TaskStatus';

export interface TaskStateChangedEvent {
  'status'?: (_zephyr_core_v1_TaskStatus);
  'exitCode'?: (number);
  'message'?: (string);
}

export interface TaskStateChangedEvent__Output {
  'status': (_zephyr_core_v1_TaskStatus__Output);
  'exitCode': (number);
  'message': (string);
}
