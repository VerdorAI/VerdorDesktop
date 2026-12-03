// Original file: proto/verdor/core/v1/workspace.proto


export interface WatchWorkspaceDirsRequest {
  'workspaceRoot'?: (string);
  'relativeDirs'?: (string)[];
  'includeGitDir'?: (boolean);
}

export interface WatchWorkspaceDirsRequest__Output {
  'workspaceRoot': (string);
  'relativeDirs': (string)[];
  'includeGitDir': (boolean);
}
