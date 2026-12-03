// Original file: proto/verdor/core/v1/common.proto

export const TaskScope = {
  TASK_SCOPE_UNSPECIFIED: 'TASK_SCOPE_UNSPECIFIED',
  TASK_SCOPE_SESSION: 'TASK_SCOPE_SESSION',
  TASK_SCOPE_WORKSPACE: 'TASK_SCOPE_WORKSPACE',
} as const;

export type TaskScope =
  | 'TASK_SCOPE_UNSPECIFIED'
  | 0
  | 'TASK_SCOPE_SESSION'
  | 1
  | 'TASK_SCOPE_WORKSPACE'
  | 2

export type TaskScope__Output = typeof TaskScope[keyof typeof TaskScope]
