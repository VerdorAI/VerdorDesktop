// Original file: proto/verdor/core/v1/artifact.proto

export const CommentTargetKind = {
  COMMENT_TARGET_KIND_UNSPECIFIED: 'COMMENT_TARGET_KIND_UNSPECIFIED',
  COMMENT_TARGET_KIND_ARTIFACT: 'COMMENT_TARGET_KIND_ARTIFACT',
  COMMENT_TARGET_KIND_WORKSPACE_FILE: 'COMMENT_TARGET_KIND_WORKSPACE_FILE',
} as const;

export type CommentTargetKind =
  | 'COMMENT_TARGET_KIND_UNSPECIFIED'
  | 0
  | 'COMMENT_TARGET_KIND_ARTIFACT'
  | 1
  | 'COMMENT_TARGET_KIND_WORKSPACE_FILE'
  | 2

export type CommentTargetKind__Output = typeof CommentTargetKind[keyof typeof CommentTargetKind]
