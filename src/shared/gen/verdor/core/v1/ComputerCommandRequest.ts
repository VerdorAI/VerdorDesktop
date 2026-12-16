// Original file: proto/verdor/core/v1/computer.proto

import type { Long } from '@grpc/proto-loader';

export interface ComputerCommandRequest {
  'requestId'?: (string);
  'leaseId'?: (string);
  'sessionId'?: (string);
  'turnId'?: (string);
  'controlEpoch'?: (number | string | Long);
  'operation'?: (string);
  'payloadJson'?: (string);
  'remainingMs'?: (number);
  'includeImage'?: (boolean);
}

export interface ComputerCommandRequest__Output {
  'requestId': (string);
  'leaseId': (string);
  'sessionId': (string);
  'turnId': (string);
  'controlEpoch': (string);
  'operation': (string);
  'payloadJson': (string);
  'remainingMs': (number);
  'includeImage': (boolean);
}
