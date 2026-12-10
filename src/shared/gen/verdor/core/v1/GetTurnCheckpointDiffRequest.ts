// Original file: proto/verdor/core/v1/session.proto


export interface GetTurnCheckpointDiffRequest {
  'sessionId'?: (string);
  'turnId'?: (string);
  'mountKey'?: (string);
  'relativePath'?: (string);
  'contextLines'?: (number);
  'maxBytes'?: (number);
}

export interface GetTurnCheckpointDiffRequest__Output {
  'sessionId': (string);
  'turnId': (string);
  'mountKey': (string);
  'relativePath': (string);
  'contextLines': (number);
  'maxBytes': (number);
}
