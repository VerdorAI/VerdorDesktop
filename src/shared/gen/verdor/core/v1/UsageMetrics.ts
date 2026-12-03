// Original file: proto/verdor/core/v1/common.proto

import type { Long } from '@grpc/proto-loader';

export interface UsageMetrics {
  'inputTokens'?: (number | string | Long);
  'outputTokens'?: (number | string | Long);
  'cacheReadTokens'?: (number | string | Long);
  'cacheWriteTokens'?: (number | string | Long);
  'costUsd'?: (number | string);
  'thoughtTokens'?: (number | string | Long);
}

export interface UsageMetrics__Output {
  'inputTokens': (string);
  'outputTokens': (string);
  'cacheReadTokens': (string);
  'cacheWriteTokens': (string);
  'costUsd': (number);
  'thoughtTokens': (string);
}
