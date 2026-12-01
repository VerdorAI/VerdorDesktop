// Original file: proto/zephyr/core/v1/workspace.proto


export interface GitFileChange {
  'path'?: (string);
  'status'?: (string);
  'staged'?: (boolean);
  'oldPath'?: (string);
}

export interface GitFileChange__Output {
  'path': (string);
  'status': (string);
  'staged': (boolean);
  'oldPath': (string);
}
