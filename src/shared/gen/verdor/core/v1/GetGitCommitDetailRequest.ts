// Original file: proto/verdor/core/v1/workspace.proto


export interface GetGitCommitDetailRequest {
  'workspaceRoot'?: (string);
  'commitHash'?: (string);
  'parentIndex'?: (number);
}

export interface GetGitCommitDetailRequest__Output {
  'workspaceRoot': (string);
  'commitHash': (string);
  'parentIndex': (number);
}
