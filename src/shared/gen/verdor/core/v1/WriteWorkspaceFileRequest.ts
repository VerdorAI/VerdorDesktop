// Original file: proto/verdor/core/v1/workspace.proto


export interface WriteWorkspaceFileRequest {
  'workspaceRoot'?: (string);
  'relativePath'?: (string);
  'textContent'?: (string);
  'expectedSha256'?: (string);
  'createIfMissing'?: (boolean);
  'forceOverwrite'?: (boolean);
}

export interface WriteWorkspaceFileRequest__Output {
  'workspaceRoot': (string);
  'relativePath': (string);
  'textContent': (string);
  'expectedSha256': (string);
  'createIfMissing': (boolean);
  'forceOverwrite': (boolean);
}
