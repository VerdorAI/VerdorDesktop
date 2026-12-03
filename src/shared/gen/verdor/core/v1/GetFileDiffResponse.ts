// Original file: proto/verdor/core/v1/workspace.proto


export interface GetFileDiffResponse {
  'unifiedDiff'?: (string);
  'additions'?: (number);
  'deletions'?: (number);
  'hunkCount'?: (number);
  'isBinary'?: (boolean);
  'truncated'?: (boolean);
}

export interface GetFileDiffResponse__Output {
  'unifiedDiff': (string);
  'additions': (number);
  'deletions': (number);
  'hunkCount': (number);
  'isBinary': (boolean);
  'truncated': (boolean);
}
