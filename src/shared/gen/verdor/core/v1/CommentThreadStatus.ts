// Original file: proto/verdor/core/v1/artifact.proto

export const CommentThreadStatus = {
  COMMENT_THREAD_STATUS_UNSPECIFIED: 'COMMENT_THREAD_STATUS_UNSPECIFIED',
  COMMENT_THREAD_STATUS_OPEN: 'COMMENT_THREAD_STATUS_OPEN',
  COMMENT_THREAD_STATUS_RESOLVED: 'COMMENT_THREAD_STATUS_RESOLVED',
} as const;

export type CommentThreadStatus =
  | 'COMMENT_THREAD_STATUS_UNSPECIFIED'
  | 0
  | 'COMMENT_THREAD_STATUS_OPEN'
  | 1
  | 'COMMENT_THREAD_STATUS_RESOLVED'
  | 2

export type CommentThreadStatus__Output = typeof CommentThreadStatus[keyof typeof CommentThreadStatus]
