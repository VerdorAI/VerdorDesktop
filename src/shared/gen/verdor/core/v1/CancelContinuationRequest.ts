// Original file: proto/verdor/core/v1/session.proto


export interface CancelContinuationRequest {
  'sessionId'?: (string);
  'previewId'?: (string);
  'operationId'?: (string);
  'abandonReconcile'?: (boolean);
}

export interface CancelContinuationRequest__Output {
  'sessionId': (string);
  'previewId': (string);
  'operationId': (string);
  'abandonReconcile': (boolean);
}
