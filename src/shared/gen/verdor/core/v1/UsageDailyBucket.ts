// Original file: proto/verdor/core/v1/usage.proto

import type { UsageMetrics as _verdor_core_v1_UsageMetrics, UsageMetrics__Output as _verdor_core_v1_UsageMetrics__Output } from '../../../verdor/core/v1/UsageMetrics';

export interface UsageDailyBucket {
  'dayKey'?: (string);
  'total'?: (_verdor_core_v1_UsageMetrics | null);
  'turnCount'?: (number);
  'byProvider'?: ({[key: string]: _verdor_core_v1_UsageMetrics});
}

export interface UsageDailyBucket__Output {
  'dayKey': (string);
  'total': (_verdor_core_v1_UsageMetrics__Output | null);
  'turnCount': (number);
  'byProvider': ({[key: string]: _verdor_core_v1_UsageMetrics__Output});
}
