// Original file: proto/verdor/core/v1/session.proto

import type { ArchiveGitFileStat as _verdor_core_v1_ArchiveGitFileStat, ArchiveGitFileStat__Output as _verdor_core_v1_ArchiveGitFileStat__Output } from '../../../verdor/core/v1/ArchiveGitFileStat';
import type { ArchiveWorktreeState as _verdor_core_v1_ArchiveWorktreeState, ArchiveWorktreeState__Output as _verdor_core_v1_ArchiveWorktreeState__Output } from '../../../verdor/core/v1/ArchiveWorktreeState';
import type { Long } from '@grpc/proto-loader';

export interface ArchiveGitMountSnapshot {
  'mountKey'?: (string);
  'repoId'?: (string);
  'mountAlias'?: (string);
  'originRootPath'?: (string);
  'capturedTargetPath'?: (string);
  'isWorktree'?: (boolean);
  'mainBranch'?: (string);
  'mainHeadCommit'?: (string);
  'mergeBaseCommit'?: (string);
  'worktreeBranch'?: (string);
  'headCommit'?: (string);
  'headCommitSubject'?: (string);
  'aheadCount'?: (number);
  'behindCount'?: (number);
  'wasDirty'?: (boolean);
  'pinnedHeadRef'?: (string);
  'pinnedWorktreeRef'?: (string);
  'hasCommittedPatch'?: (boolean);
  'hasUncommittedPatch'?: (boolean);
  'patchBundleBytes'?: (number | string | Long);
  'changedFiles'?: (_verdor_core_v1_ArchiveGitFileStat)[];
  'skippedLargeFiles'?: (string)[];
  'currentWorktreeState'?: (_verdor_core_v1_ArchiveWorktreeState);
  'snapshotExpiresUnixMs'?: (number | string | Long);
  'snapshotPurgedUnixMs'?: (number | string | Long);
  'snapshotSkipReason'?: (string);
}

export interface ArchiveGitMountSnapshot__Output {
  'mountKey': (string);
  'repoId': (string);
  'mountAlias': (string);
  'originRootPath': (string);
  'capturedTargetPath': (string);
  'isWorktree': (boolean);
  'mainBranch': (string);
  'mainHeadCommit': (string);
  'mergeBaseCommit': (string);
  'worktreeBranch': (string);
  'headCommit': (string);
  'headCommitSubject': (string);
  'aheadCount': (number);
  'behindCount': (number);
  'wasDirty': (boolean);
  'pinnedHeadRef': (string);
  'pinnedWorktreeRef': (string);
  'hasCommittedPatch': (boolean);
  'hasUncommittedPatch': (boolean);
  'patchBundleBytes': (string);
  'changedFiles': (_verdor_core_v1_ArchiveGitFileStat__Output)[];
  'skippedLargeFiles': (string)[];
  'currentWorktreeState': (_verdor_core_v1_ArchiveWorktreeState__Output);
  'snapshotExpiresUnixMs': (string);
  'snapshotPurgedUnixMs': (string);
  'snapshotSkipReason': (string);
}
