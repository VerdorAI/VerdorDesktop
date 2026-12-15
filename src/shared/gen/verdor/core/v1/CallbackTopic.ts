// Original file: proto/verdor/core/v1/callback.proto

export const CallbackTopic = {
  CALLBACK_TOPIC_UNSPECIFIED: 'CALLBACK_TOPIC_UNSPECIFIED',
  CALLBACK_TOPIC_TOOL_EDIT_PROGRESS: 'CALLBACK_TOPIC_TOOL_EDIT_PROGRESS',
  CALLBACK_TOPIC_WORKSPACE_DIFF_CHANGED: 'CALLBACK_TOPIC_WORKSPACE_DIFF_CHANGED',
} as const;

export type CallbackTopic =
  | 'CALLBACK_TOPIC_UNSPECIFIED'
  | 0
  | 'CALLBACK_TOPIC_TOOL_EDIT_PROGRESS'
  | 1
  | 'CALLBACK_TOPIC_WORKSPACE_DIFF_CHANGED'
  | 2

export type CallbackTopic__Output = typeof CallbackTopic[keyof typeof CallbackTopic]
