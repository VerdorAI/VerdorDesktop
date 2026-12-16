// Original file: proto/verdor/core/v1/computer.proto


export interface ComputerCancelCommand {
  'requestId'?: (string);
  'leaseId'?: (string);
  'reason'?: (string);
}

export interface ComputerCancelCommand__Output {
  'requestId': (string);
  'leaseId': (string);
  'reason': (string);
}
