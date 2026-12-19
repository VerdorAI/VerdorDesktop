// Original file: proto/verdor/core/v1/automation.proto

import type { Long } from '@grpc/proto-loader';

export interface RotateAutomationWebhookSecretRequest {
  'scheduleId'?: (string);
  'expectedRevision'?: (number | string | Long);
}

export interface RotateAutomationWebhookSecretRequest__Output {
  'scheduleId': (string);
  'expectedRevision': (string);
}
