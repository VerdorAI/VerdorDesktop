// Original file: proto/verdor/core/v1/workspace.proto

export const GitCommitSortOrder = {
  GIT_COMMIT_SORT_ORDER_UNSPECIFIED: 'GIT_COMMIT_SORT_ORDER_UNSPECIFIED',
  GIT_COMMIT_SORT_ORDER_TOPO: 'GIT_COMMIT_SORT_ORDER_TOPO',
  GIT_COMMIT_SORT_ORDER_DATE: 'GIT_COMMIT_SORT_ORDER_DATE',
} as const;

export type GitCommitSortOrder =
  | 'GIT_COMMIT_SORT_ORDER_UNSPECIFIED'
  | 0
  | 'GIT_COMMIT_SORT_ORDER_TOPO'
  | 1
  | 'GIT_COMMIT_SORT_ORDER_DATE'
  | 2

export type GitCommitSortOrder__Output = typeof GitCommitSortOrder[keyof typeof GitCommitSortOrder]
