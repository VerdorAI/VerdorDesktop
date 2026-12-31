// Original file: proto/verdor/core/v1/workspace.proto


export interface GetFileDiffContentsRequest {
  'workspaceRoot'?: (string);
  'relativePath'?: (string);
  'staged'?: (boolean);
  'commitHash'?: (string);
  'maxSideBytes'?: (number);
  'parentIndex'?: (number);
  'oldRelativePath'?: (string);
}

export interface GetFileDiffContentsRequest__Output {
  'workspaceRoot': (string);
  'relativePath': (string);
  'staged': (boolean);
  'commitHash': (string);
  'maxSideBytes': (number);
  'parentIndex': (number);
  'oldRelativePath': (string);
}
