// Original file: proto/verdor/core/v1/common.proto

export const TaskStatus = {
  TASK_STATUS_UNSPECIFIED: 'TASK_STATUS_UNSPECIFIED',
  TASK_STATUS_RUNNING: 'TASK_STATUS_RUNNING',
  TASK_STATUS_EXITED: 'TASK_STATUS_EXITED',
  TASK_STATUS_KILLED: 'TASK_STATUS_KILLED',
  TASK_STATUS_FAILED: 'TASK_STATUS_FAILED',
} as const;

export type TaskStatus =
  | 'TASK_STATUS_UNSPECIFIED'
  | 0
  | 'TASK_STATUS_RUNNING'
  | 1
  | 'TASK_STATUS_EXITED'
  | 2
  | 'TASK_STATUS_KILLED'
  | 3
  | 'TASK_STATUS_FAILED'
  | 4

export type TaskStatus__Output = typeof TaskStatus[keyof typeof TaskStatus]
