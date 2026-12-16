// Original file: proto/verdor/core/v1/computer.proto


export interface ComputerRevokeLease {
  'leaseId'?: (string);
  'sessionId'?: (string);
  'turnId'?: (string);
  'reason'?: (string);
}

export interface ComputerRevokeLease__Output {
  'leaseId': (string);
  'sessionId': (string);
  'turnId': (string);
  'reason': (string);
}
