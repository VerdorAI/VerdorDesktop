// Original file: proto/verdor/core/v1/workspace.proto


export interface ListDirectoryRequest {
  'workspaceRoot'?: (string);
  'relativeDir'?: (string);
  'includeIgnored'?: (boolean);
}

export interface ListDirectoryRequest__Output {
  'workspaceRoot': (string);
  'relativeDir': (string);
  'includeIgnored': (boolean);
}
