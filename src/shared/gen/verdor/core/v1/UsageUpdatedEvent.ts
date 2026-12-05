// Original file: proto/verdor/core/v1/session.proto

import type { UsageMetrics as _verdor_core_v1_UsageMetrics, UsageMetrics__Output as _verdor_core_v1_UsageMetrics__Output } from '../../../verdor/core/v1/UsageMetrics';
import type { ContextWindowMetrics as _verdor_core_v1_ContextWindowMetrics, ContextWindowMetrics__Output as _verdor_core_v1_ContextWindowMetrics__Output } from '../../../verdor/core/v1/ContextWindowMetrics';

export interface UsageUpdatedEvent {
  'turnUsage'?: (_verdor_core_v1_UsageMetrics | null);
  'sessionTotal'?: (_verdor_core_v1_UsageMetrics | null);
  'contextWindow'?: (_verdor_core_v1_ContextWindowMetrics | null);
}

export interface UsageUpdatedEvent__Output {
  'turnUsage': (_verdor_core_v1_UsageMetrics__Output | null);
  'sessionTotal': (_verdor_core_v1_UsageMetrics__Output | null);
  'contextWindow': (_verdor_core_v1_ContextWindowMetrics__Output | null);
}
