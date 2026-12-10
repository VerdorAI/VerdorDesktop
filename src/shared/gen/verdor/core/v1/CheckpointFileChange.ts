// Original file: proto/verdor/core/v1/session.proto


export interface CheckpointFileChange {
  'mountKey'?: (string);
  'mountAlias'?: (string);
  'path'?: (string);
  'oldPath'?: (string);
  'status'?: (string);
  'additions'?: (number);
  'deletions'?: (number);
  'isBinary'?: (boolean);
}

export interface CheckpointFileChange__Output {
  'mountKey': (string);
  'mountAlias': (string);
  'path': (string);
  'oldPath': (string);
  'status': (string);
  'additions': (number);
  'deletions': (number);
  'isBinary': (boolean);
}
