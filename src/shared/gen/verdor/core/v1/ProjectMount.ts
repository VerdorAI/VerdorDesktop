// Original file: proto/verdor/core/v1/project.proto


export interface ProjectMount {
  'mountId'?: (string);
  'repoId'?: (string);
  'mountAlias'?: (string);
  'originRootPath'?: (string);
  'activeTargetPath'?: (string);
  'activeWorktreeBranch'?: (string);
  'status'?: (string);
  'isWorktree'?: (boolean);
  'sortOrder'?: (number);
  'mountKind'?: (string);
  'remoteUrl'?: (string);
  'cloneRef'?: (string);
  'cloneDepth'?: (number);
  'parentMountId'?: (string);
  'autoAttachNewWorktrees'?: (boolean);
}

export interface ProjectMount__Output {
  'mountId': (string);
  'repoId': (string);
  'mountAlias': (string);
  'originRootPath': (string);
  'activeTargetPath': (string);
  'activeWorktreeBranch': (string);
  'status': (string);
  'isWorktree': (boolean);
  'sortOrder': (number);
  'mountKind': (string);
  'remoteUrl': (string);
  'cloneRef': (string);
  'cloneDepth': (number);
  'parentMountId': (string);
  'autoAttachNewWorktrees': (boolean);
}
