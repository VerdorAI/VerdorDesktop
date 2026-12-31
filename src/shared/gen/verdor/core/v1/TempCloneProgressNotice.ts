// Original file: proto/verdor/core/v1/notice.proto


export interface TempCloneProgressNotice {
  'projectId'?: (string);
  'clientOperationId'?: (string);
  'remoteUrl'?: (string);
  'mountAlias'?: (string);
  'stage'?: (string);
  'percent'?: (number);
  'detail'?: (string);
  'errorReason'?: (string);
}

export interface TempCloneProgressNotice__Output {
  'projectId': (string);
  'clientOperationId': (string);
  'remoteUrl': (string);
  'mountAlias': (string);
  'stage': (string);
  'percent': (number);
  'detail': (string);
  'errorReason': (string);
}
