// Original file: proto/verdor/core/v1/project.proto

import type { TempCloneSpec as _verdor_core_v1_TempCloneSpec, TempCloneSpec__Output as _verdor_core_v1_TempCloneSpec__Output } from '../../../verdor/core/v1/TempCloneSpec';

export interface ProjectMountSpec {
  'repoId'?: (string);
  'mountAlias'?: (string);
  'worktreePath'?: (string);
  'worktreeBranch'?: (string);
  'createBranch'?: (string);
  'baseRef'?: (string);
  'autoAttachNewWorktrees'?: (boolean);
  'tempClone'?: (_verdor_core_v1_TempCloneSpec | null);
}

export interface ProjectMountSpec__Output {
  'repoId': (string);
  'mountAlias': (string);
  'worktreePath': (string);
  'worktreeBranch': (string);
  'createBranch': (string);
  'baseRef': (string);
  'autoAttachNewWorktrees': (boolean);
  'tempClone': (_verdor_core_v1_TempCloneSpec__Output | null);
}
