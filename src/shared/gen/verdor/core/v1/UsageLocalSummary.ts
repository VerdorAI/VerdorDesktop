// Original file: proto/verdor/core/v1/usage.proto

import type { UsageMetrics as _verdor_core_v1_UsageMetrics, UsageMetrics__Output as _verdor_core_v1_UsageMetrics__Output } from '../../../verdor/core/v1/UsageMetrics';

export interface UsageLocalSummary {
  'total'?: (_verdor_core_v1_UsageMetrics | null);
  'cacheHitRate'?: (number | string);
  'totalTurns'?: (number);
  'activeSessions'?: (number);
  'activeProviders'?: (number);
  'hasEstimatedCost'?: (boolean);
}

export interface UsageLocalSummary__Output {
  'total': (_verdor_core_v1_UsageMetrics__Output | null);
  'cacheHitRate': (number);
  'totalTurns': (number);
  'activeSessions': (number);
  'activeProviders': (number);
  'hasEstimatedCost': (boolean);
}
