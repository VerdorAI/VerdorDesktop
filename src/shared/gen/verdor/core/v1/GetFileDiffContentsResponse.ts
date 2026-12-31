// Original file: proto/verdor/core/v1/workspace.proto


export interface GetFileDiffContentsResponse {
  'oldContent'?: (string);
  'newContent'?: (string);
  'baseContent'?: (string);
  'oursContent'?: (string);
  'theirsContent'?: (string);
  'oldMissing'?: (boolean);
  'newMissing'?: (boolean);
  'isBinary'?: (boolean);
  'isConflict'?: (boolean);
  'truncated'?: (boolean);
  'newSha256'?: (string);
  'oldLabel'?: (string);
  'newLabel'?: (string);
  'baseMissing'?: (boolean);
  'oursMissing'?: (boolean);
  'theirsMissing'?: (boolean);
  'conflictStatus'?: (string);
}

export interface GetFileDiffContentsResponse__Output {
  'oldContent': (string);
  'newContent': (string);
  'baseContent': (string);
  'oursContent': (string);
  'theirsContent': (string);
  'oldMissing': (boolean);
  'newMissing': (boolean);
  'isBinary': (boolean);
  'isConflict': (boolean);
  'truncated': (boolean);
  'newSha256': (string);
  'oldLabel': (string);
  'newLabel': (string);
  'baseMissing': (boolean);
  'oursMissing': (boolean);
  'theirsMissing': (boolean);
  'conflictStatus': (string);
}
