// Original file: proto/zephyr/core/v1/session.proto


export interface DeleteSessionRequest {
  'sessionId'?: (string);
  'cleanupWorktree'?: (boolean);
  'forceDirtyWorktree'?: (boolean);
}

export interface DeleteSessionRequest__Output {
  'sessionId': (string);
  'cleanupWorktree': (boolean);
  'forceDirtyWorktree': (boolean);
}
