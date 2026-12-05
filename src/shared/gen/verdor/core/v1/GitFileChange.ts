// Original file: proto/verdor/core/v1/workspace.proto


export interface GitFileChange {
  'path'?: (string);
  'status'?: (string);
  'staged'?: (boolean);
  'oldPath'?: (string);
  'additions'?: (number);
  'deletions'?: (number);
  'hasStats'?: (boolean);
  'isBinary'?: (boolean);
  'stagedAdditions'?: (number);
  'stagedDeletions'?: (number);
  'hasStagedStats'?: (boolean);
  'stagedIsBinary'?: (boolean);
}

export interface GitFileChange__Output {
  'path': (string);
  'status': (string);
  'staged': (boolean);
  'oldPath': (string);
  'additions': (number);
  'deletions': (number);
  'hasStats': (boolean);
  'isBinary': (boolean);
  'stagedAdditions': (number);
  'stagedDeletions': (number);
  'hasStagedStats': (boolean);
  'stagedIsBinary': (boolean);
}
