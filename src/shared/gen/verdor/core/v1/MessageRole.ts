// Original file: proto/verdor/core/v1/session.proto

export const MessageRole = {
  MESSAGE_ROLE_UNSPECIFIED: 'MESSAGE_ROLE_UNSPECIFIED',
  MESSAGE_ROLE_USER: 'MESSAGE_ROLE_USER',
  MESSAGE_ROLE_ASSISTANT: 'MESSAGE_ROLE_ASSISTANT',
  MESSAGE_ROLE_TOOL: 'MESSAGE_ROLE_TOOL',
  MESSAGE_ROLE_SYSTEM: 'MESSAGE_ROLE_SYSTEM',
} as const;

export type MessageRole =
  | 'MESSAGE_ROLE_UNSPECIFIED'
  | 0
  | 'MESSAGE_ROLE_USER'
  | 1
  | 'MESSAGE_ROLE_ASSISTANT'
  | 2
  | 'MESSAGE_ROLE_TOOL'
  | 3
  | 'MESSAGE_ROLE_SYSTEM'
  | 4

export type MessageRole__Output = typeof MessageRole[keyof typeof MessageRole]
