// Original file: proto/verdor/core/v1/usage.proto

import type { UsageMetrics as _verdor_core_v1_UsageMetrics, UsageMetrics__Output as _verdor_core_v1_UsageMetrics__Output } from '../../../verdor/core/v1/UsageMetrics';

export interface ModelUsageRow {
  'providerId'?: (string);
  'providerDisplayName'?: (string);
  'iconKey'?: (string);
  'modelId'?: (string);
  'usage'?: (_verdor_core_v1_UsageMetrics | null);
  'turnCount'?: (number);
  'costEstimated'?: (boolean);
  'accountId'?: (string);
  'accountLabel'?: (string);
}

export interface ModelUsageRow__Output {
  'providerId': (string);
  'providerDisplayName': (string);
  'iconKey': (string);
  'modelId': (string);
  'usage': (_verdor_core_v1_UsageMetrics__Output | null);
  'turnCount': (number);
  'costEstimated': (boolean);
  'accountId': (string);
  'accountLabel': (string);
}
