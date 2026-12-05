// Original file: proto/verdor/core/v1/session.proto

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
}
