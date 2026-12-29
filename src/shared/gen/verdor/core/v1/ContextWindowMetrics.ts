// Original file: proto/verdor/core/v1/session.proto

import type { ContextCompositionBreakdown as _verdor_core_v1_ContextCompositionBreakdown, ContextCompositionBreakdown__Output as _verdor_core_v1_ContextCompositionBreakdown__Output } from '../../../verdor/core/v1/ContextCompositionBreakdown';
import type { Long } from '@grpc/proto-loader';

export interface ContextWindowMetrics {
  'usedTokens'?: (number | string | Long);
  'maxTokens'?: (number | string | Long);
  'inputTokens'?: (number | string | Long);
  'outputTokens'?: (number | string | Long);
  'thoughtTokens'?: (number | string | Long);
  'cacheReadTokens'?: (number | string | Long);
  'cacheWriteTokens'?: (number | string | Long);
  'compacted'?: (boolean);
  'composition'?: (_verdor_core_v1_ContextCompositionBreakdown | null);
}

export interface ContextWindowMetrics__Output {
  'usedTokens': (string);
  'maxTokens': (string);
  'inputTokens': (string);
  'outputTokens': (string);
  'thoughtTokens': (string);
  'cacheReadTokens': (string);
  'cacheWriteTokens': (string);
  'compacted': (boolean);
  'composition': (_verdor_core_v1_ContextCompositionBreakdown__Output | null);
}
