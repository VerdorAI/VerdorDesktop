// Original file: proto/verdor/core/v1/artifact.proto

export const CommentAuthorKind = {
  COMMENT_AUTHOR_KIND_UNSPECIFIED: 'COMMENT_AUTHOR_KIND_UNSPECIFIED',
  COMMENT_AUTHOR_KIND_USER: 'COMMENT_AUTHOR_KIND_USER',
  COMMENT_AUTHOR_KIND_AGENT: 'COMMENT_AUTHOR_KIND_AGENT',
} as const;

export type CommentAuthorKind =
  | 'COMMENT_AUTHOR_KIND_UNSPECIFIED'
  | 0
  | 'COMMENT_AUTHOR_KIND_USER'
  | 1
  | 'COMMENT_AUTHOR_KIND_AGENT'
  | 2

export type CommentAuthorKind__Output = typeof CommentAuthorKind[keyof typeof CommentAuthorKind]
