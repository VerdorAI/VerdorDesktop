// Original file: proto/verdor/core/v1/workspace.proto


export interface ReadWorkspaceFileRequest {
  'workspaceRoot'?: (string);
  'relativePath'?: (string);
  'offsetBytes'?: (number);
  'maxBytes'?: (number);
  'allowBinaryImage'?: (boolean);
}

export interface ReadWorkspaceFileRequest__Output {
  'workspaceRoot': (string);
  'relativePath': (string);
  'offsetBytes': (number);
  'maxBytes': (number);
  'allowBinaryImage': (boolean);
}
