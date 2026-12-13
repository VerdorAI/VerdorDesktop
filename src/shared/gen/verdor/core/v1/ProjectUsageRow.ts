// Original file: proto/verdor/core/v1/usage.proto

import type { UsageMetrics as _verdor_core_v1_UsageMetrics, UsageMetrics__Output as _verdor_core_v1_UsageMetrics__Output } from '../../../verdor/core/v1/UsageMetrics';

export interface ProjectUsageRow {
  'projectId'?: (string);
  'displayName'?: (string);
  'usage'?: (_verdor_core_v1_UsageMetrics | null);
  'sessionCount'?: (number);
  'turnCount'?: (number);
}

export interface ProjectUsageRow__Output {
  'projectId': (string);
  'displayName': (string);
  'usage': (_verdor_core_v1_UsageMetrics__Output | null);
  'sessionCount': (number);
  'turnCount': (number);
}
