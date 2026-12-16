// Original file: proto/verdor/core/v1/computer.proto


export interface ComputerPrepareTurnRequest {
  'prepareId'?: (string);
  'sessionId'?: (string);
  'clientCmdId'?: (string);
  'targetAlias'?: (string);
  'targetFingerprint'?: (string);
  'contentDigestSha256'?: (string);
  'idleTimeoutMs'?: (number);
  'hardTimeoutMs'?: (number);
}

export interface ComputerPrepareTurnRequest__Output {
  'prepareId': (string);
  'sessionId': (string);
  'clientCmdId': (string);
  'targetAlias': (string);
  'targetFingerprint': (string);
  'contentDigestSha256': (string);
  'idleTimeoutMs': (number);
  'hardTimeoutMs': (number);
}
