// Original file: proto/verdor/core/v1/session.proto


export interface ArchiveGitFileStat {
  'path'?: (string);
  'oldPath'?: (string);
  'status'?: (string);
  'staged'?: (boolean);
  'additions'?: (number);
  'deletions'?: (number);
  'isBinary'?: (boolean);
}

export interface ArchiveGitFileStat__Output {
  'path': (string);
  'oldPath': (string);
  'status': (string);
  'staged': (boolean);
  'additions': (number);
  'deletions': (number);
  'isBinary': (boolean);
}
