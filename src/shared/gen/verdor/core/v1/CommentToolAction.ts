// Original file: proto/verdor/core/v1/native_tool.proto

export const CommentToolAction = {
  COMMENT_TOOL_ACTION_UNSPECIFIED: 'COMMENT_TOOL_ACTION_UNSPECIFIED',
  COMMENT_TOOL_ACTION_READ: 'COMMENT_TOOL_ACTION_READ',
  COMMENT_TOOL_ACTION_REPLY: 'COMMENT_TOOL_ACTION_REPLY',
  COMMENT_TOOL_ACTION_RESOLVE: 'COMMENT_TOOL_ACTION_RESOLVE',
} as const;

export type CommentToolAction =
  | 'COMMENT_TOOL_ACTION_UNSPECIFIED'
  | 0
  | 'COMMENT_TOOL_ACTION_READ'
  | 1
  | 'COMMENT_TOOL_ACTION_REPLY'
  | 2
  | 'COMMENT_TOOL_ACTION_RESOLVE'
  | 3

export type CommentToolAction__Output = typeof CommentToolAction[keyof typeof CommentToolAction]
