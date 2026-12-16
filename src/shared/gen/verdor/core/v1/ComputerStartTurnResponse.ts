// Original file: proto/verdor/core/v1/computer.proto

import type { Long } from '@grpc/proto-loader';

export interface ComputerStartTurnResponse {
  'startId'?: (string);
  'ok'?: (boolean);
  'leaseId'?: (string);
  'turnId'?: (string);
  'controlEpoch'?: (number | string | Long);
  'seq'?: (number | string | Long);
  'errorCode'?: (string);
  'errorMessage'?: (string);
}

export interface ComputerStartTurnResponse__Output {
  'startId': (string);
  'ok': (boolean);
  'leaseId': (string);
  'turnId': (string);
  'controlEpoch': (string);
  'seq': (string);
  'errorCode': (string);
  'errorMessage': (string);
}
