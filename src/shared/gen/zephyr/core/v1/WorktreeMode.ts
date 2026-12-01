// Original file: proto/zephyr/core/v1/common.proto

export const WorktreeMode = {
  WORKTREE_MODE_UNSPECIFIED: 'WORKTREE_MODE_UNSPECIFIED',
  WORKTREE_MODE_NONE: 'WORKTREE_MODE_NONE',
  WORKTREE_MODE_AUTO: 'WORKTREE_MODE_AUTO',
  WORKTREE_MODE_EXISTING: 'WORKTREE_MODE_EXISTING',
} as const;

export type WorktreeMode =
  | 'WORKTREE_MODE_UNSPECIFIED'
  | 0
  | 'WORKTREE_MODE_NONE'
  | 1
  | 'WORKTREE_MODE_AUTO'
  | 2
  | 'WORKTREE_MODE_EXISTING'
  | 3

export type WorktreeMode__Output = typeof WorktreeMode[keyof typeof WorktreeMode]
