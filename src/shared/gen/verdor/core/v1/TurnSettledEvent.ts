// Original file: proto/verdor/core/v1/session.proto

import type { TurnStatus as _verdor_core_v1_TurnStatus, TurnStatus__Output as _verdor_core_v1_TurnStatus__Output } from '../../../verdor/core/v1/TurnStatus';
import type { UsageMetrics as _verdor_core_v1_UsageMetrics, UsageMetrics__Output as _verdor_core_v1_UsageMetrics__Output } from '../../../verdor/core/v1/UsageMetrics';
import type { ContextWindowMetrics as _verdor_core_v1_ContextWindowMetrics, ContextWindowMetrics__Output as _verdor_core_v1_ContextWindowMetrics__Output } from '../../../verdor/core/v1/ContextWindowMetrics';

export interface TurnSettledEvent {
  'status'?: (_verdor_core_v1_TurnStatus);
  'errorMessage'?: (string);
  'turnUsage'?: (_verdor_core_v1_UsageMetrics | null);
  'undoCount'?: (number);
  'contextWindow'?: (_verdor_core_v1_ContextWindowMetrics | null);
  'errorReason'?: (string);
  'errorMetadata'?: ({[key: string]: string});
}

export interface TurnSettledEvent__Output {
  'status': (_verdor_core_v1_TurnStatus__Output);
  'errorMessage': (string);
  'turnUsage': (_verdor_core_v1_UsageMetrics__Output | null);
  'undoCount': (number);
  'contextWindow': (_verdor_core_v1_ContextWindowMetrics__Output | null);
  'errorReason': (string);
  'errorMetadata': ({[key: string]: string});
}
