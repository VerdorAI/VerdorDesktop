// Original file: proto/verdor/core/v1/automation.proto

import type { Long } from '@grpc/proto-loader';

export interface RunAutomationRequest {
  'scheduleId'?: (string);
  'requestId'?: (string);
  'expectedRevision'?: (number | string | Long);
}

export interface RunAutomationRequest__Output {
  'scheduleId': (string);
  'requestId': (string);
  'expectedRevision': (string);
}
