// Original file: proto/verdor/core/v1/workspace.proto


export interface GetGitCommitFileDiffRequest {
  'workspaceRoot'?: (string);
  'commitHash'?: (string);
  'relativePath'?: (string);
  'parentIndex'?: (number);
  'contextLines'?: (number);
  'maxBytes'?: (number);
  'oldRelativePath'?: (string);
}

export interface GetGitCommitFileDiffRequest__Output {
  'workspaceRoot': (string);
  'commitHash': (string);
  'relativePath': (string);
  'parentIndex': (number);
  'contextLines': (number);
  'maxBytes': (number);
  'oldRelativePath': (string);
}
