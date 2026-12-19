// Original file: proto/verdor/core/v1/automation.proto

import type { Long } from '@grpc/proto-loader';

export interface DeleteAutomationRequest {
  'scheduleId'?: (string);
  'expectedRevision'?: (number | string | Long);
}

export interface DeleteAutomationRequest__Output {
  'scheduleId': (string);
  'expectedRevision': (string);
}
