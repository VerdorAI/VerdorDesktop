// Original file: proto/verdor/core/v1/workspace.proto


export interface GetFileDiffRequest {
  'workspaceRoot'?: (string);
  'relativePath'?: (string);
  'staged'?: (boolean);
  'contextLines'?: (number);
  'maxBytes'?: (number);
}

export interface GetFileDiffRequest__Output {
  'workspaceRoot': (string);
  'relativePath': (string);
  'staged': (boolean);
  'contextLines': (number);
  'maxBytes': (number);
}
