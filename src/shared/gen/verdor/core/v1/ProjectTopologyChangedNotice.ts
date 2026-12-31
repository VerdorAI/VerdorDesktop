// Original file: proto/verdor/core/v1/notice.proto


export interface ProjectTopologyChangedNotice {
  'projectId'?: (string);
  'action'?: (string);
  'mountId'?: (string);
  'mountAlias'?: (string);
  'activeTargetPath'?: (string);
  'activeWorktreeBranch'?: (string);
  'layoutMode'?: (string);
  'isWorktree'?: (boolean);
  'mountKind'?: (string);
  'remoteUrl'?: (string);
}

export interface ProjectTopologyChangedNotice__Output {
  'projectId': (string);
  'action': (string);
  'mountId': (string);
  'mountAlias': (string);
  'activeTargetPath': (string);
  'activeWorktreeBranch': (string);
  'layoutMode': (string);
  'isWorktree': (boolean);
  'mountKind': (string);
  'remoteUrl': (string);
}
