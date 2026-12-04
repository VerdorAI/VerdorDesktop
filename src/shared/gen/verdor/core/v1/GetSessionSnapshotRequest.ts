// Original file: proto/verdor/core/v1/session.proto


export interface GetSessionSnapshotRequest {
  'sessionId'?: (string);
  'recentEventLimit'?: (number);
  'recentMessageLimit'?: (number);
}

export interface GetSessionSnapshotRequest__Output {
  'sessionId': (string);
  'recentEventLimit': (number);
  'recentMessageLimit': (number);
}
