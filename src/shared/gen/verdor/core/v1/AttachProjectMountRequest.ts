// Original file: proto/verdor/core/v1/project.proto


export interface AttachProjectMountRequest {
  'projectId'?: (string);
  'repoId'?: (string);
  'mountAlias'?: (string);
  'worktreePath'?: (string);
  'worktreeBranch'?: (string);
  'createBranch'?: (string);
  'baseRef'?: (string);
  'autoAttachNewWorktrees'?: (boolean);
  'parentMountId'?: (string);
}

export interface AttachProjectMountRequest__Output {
  'projectId': (string);
  'repoId': (string);
  'mountAlias': (string);
  'worktreePath': (string);
  'worktreeBranch': (string);
  'createBranch': (string);
  'baseRef': (string);
  'autoAttachNewWorktrees': (boolean);
  'parentMountId': (string);
}
