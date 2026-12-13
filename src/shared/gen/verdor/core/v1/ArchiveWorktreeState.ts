// Original file: proto/verdor/core/v1/session.proto

export const ArchiveWorktreeState = {
  ARCHIVE_WORKTREE_STATE_UNSPECIFIED: 'ARCHIVE_WORKTREE_STATE_UNSPECIFIED',
  ARCHIVE_WORKTREE_STATE_PRESENT: 'ARCHIVE_WORKTREE_STATE_PRESENT',
  ARCHIVE_WORKTREE_STATE_RECLAIMED: 'ARCHIVE_WORKTREE_STATE_RECLAIMED',
} as const;

export type ArchiveWorktreeState =
  | 'ARCHIVE_WORKTREE_STATE_UNSPECIFIED'
  | 0
  | 'ARCHIVE_WORKTREE_STATE_PRESENT'
  | 1
  | 'ARCHIVE_WORKTREE_STATE_RECLAIMED'
  | 2

export type ArchiveWorktreeState__Output = typeof ArchiveWorktreeState[keyof typeof ArchiveWorktreeState]
