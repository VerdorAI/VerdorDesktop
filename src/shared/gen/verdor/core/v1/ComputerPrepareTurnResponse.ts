// Original file: proto/verdor/core/v1/computer.proto


export interface ComputerPrepareTurnResponse {
  'prepareId'?: (string);
  'ok'?: (boolean);
  'commitTicket'?: (string);
  'expiresInMs'?: (number);
  'errorCode'?: (string);
  'errorMessage'?: (string);
}

export interface ComputerPrepareTurnResponse__Output {
  'prepareId': (string);
  'ok': (boolean);
  'commitTicket': (string);
  'expiresInMs': (number);
  'errorCode': (string);
  'errorMessage': (string);
}
