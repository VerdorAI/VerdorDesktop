// Original file: proto/zephyr/core/v1/workspace.proto


export interface WorktreeInfo {
  'path'?: (string);
  'branch'?: (string);
  'headCommit'?: (string);
  'isMain'?: (boolean);
  'isDetached'?: (boolean);
  'dirty'?: (boolean);
}

export interface WorktreeInfo__Output {
  'path': (string);
  'branch': (string);
  'headCommit': (string);
  'isMain': (boolean);
  'isDetached': (boolean);
  'dirty': (boolean);
}
