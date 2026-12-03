// Original file: proto/verdor/core/v1/notice.proto


export interface WorkspaceFsChangedNotice {
  'workspaceRoot'?: (string);
  'changedDirs'?: (string)[];
  'gitChanged'?: (boolean);
}

export interface WorkspaceFsChangedNotice__Output {
  'workspaceRoot': (string);
  'changedDirs': (string)[];
  'gitChanged': (boolean);
}
