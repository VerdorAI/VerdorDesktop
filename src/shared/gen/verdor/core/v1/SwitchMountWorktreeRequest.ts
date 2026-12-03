// Original file: proto/verdor/core/v1/project.proto


export interface SwitchMountWorktreeRequest {
  'projectId'?: (string);
  'mountId'?: (string);
  'targetWorktreePath'?: (string);
  'createBranch'?: (string);
  'baseRef'?: (string);
  'resetToOrigin'?: (boolean);
  'force'?: (boolean);
}

export interface SwitchMountWorktreeRequest__Output {
  'projectId': (string);
  'mountId': (string);
  'targetWorktreePath': (string);
  'createBranch': (string);
  'baseRef': (string);
  'resetToOrigin': (boolean);
  'force': (boolean);
}
