// Original file: proto/verdor/core/v1/background.proto

export const TaskLogFormat = {
  TASK_LOG_FORMAT_UNSPECIFIED: 'TASK_LOG_FORMAT_UNSPECIFIED',
  TASK_LOG_FORMAT_ANSI_STREAM: 'TASK_LOG_FORMAT_ANSI_STREAM',
  TASK_LOG_FORMAT_STRUCTURED_TIMELINE: 'TASK_LOG_FORMAT_STRUCTURED_TIMELINE',
} as const;

export type TaskLogFormat =
  | 'TASK_LOG_FORMAT_UNSPECIFIED'
  | 0
  | 'TASK_LOG_FORMAT_ANSI_STREAM'
  | 1
  | 'TASK_LOG_FORMAT_STRUCTURED_TIMELINE'
  | 2

export type TaskLogFormat__Output = typeof TaskLogFormat[keyof typeof TaskLogFormat]
