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
}
