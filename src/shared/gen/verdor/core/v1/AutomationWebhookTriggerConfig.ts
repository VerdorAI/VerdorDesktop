// Original file: proto/verdor/core/v1/automation.proto

import type { Long } from '@grpc/proto-loader';

export interface AutomationWebhookTriggerConfig {
  'secretConfigured'?: (boolean);
  'secretHint'?: (string);
  'endpointPath'?: (string);
  'secretRotatedUnixMs'?: (number | string | Long);
}

export interface AutomationWebhookTriggerConfig__Output {
  'secretConfigured': (boolean);
  'secretHint': (string);
  'endpointPath': (string);
  'secretRotatedUnixMs': (string);
}
