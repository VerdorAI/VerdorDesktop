// Original file: proto/zephyr/core/v1/workspace.proto


export interface RemoveWorktreeRequest {
  'workspaceRoot'?: (string);
  'worktreePath'?: (string);
  'force'?: (boolean);
}

export interface RemoveWorktreeRequest__Output {
  'workspaceRoot': (string);
  'worktreePath': (string);
  'force': (boolean);
}
