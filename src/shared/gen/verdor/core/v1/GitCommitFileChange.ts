// Original file: proto/verdor/core/v1/workspace.proto


export interface GitCommitFileChange {
  'path'?: (string);
  'oldPath'?: (string);
  'status'?: (string);
  'additions'?: (number);
  'deletions'?: (number);
  'hasStats'?: (boolean);
  'isBinary'?: (boolean);
}

export interface GitCommitFileChange__Output {
  'path': (string);
  'oldPath': (string);
  'status': (string);
  'additions': (number);
  'deletions': (number);
  'hasStats': (boolean);
  'isBinary': (boolean);
}
