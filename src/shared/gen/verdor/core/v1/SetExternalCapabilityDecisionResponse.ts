// Original file: proto/verdor/core/v1/plugin.proto

import type { Long } from '@grpc/proto-loader';

export interface SetExternalCapabilityDecisionResponse {
  'originKey'?: (string);
  'approvalState'?: (string);
  'approved'?: (boolean);
  'enabled'?: (boolean);
  'decisionRev'?: (number | string | Long);
}

export interface SetExternalCapabilityDecisionResponse__Output {
  'originKey': (string);
  'approvalState': (string);
  'approved': (boolean);
  'enabled': (boolean);
  'decisionRev': (string);
}
