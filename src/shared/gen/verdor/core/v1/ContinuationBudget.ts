// Original file: proto/verdor/core/v1/session.proto

import type { Long } from '@grpc/proto-loader';

export interface ContinuationBudget {
  'known'?: (boolean);
  'contextWindowTokens'?: (number | string | Long);
  'availableInputTokens'?: (number | string | Long);
  'estimatedFullTokens'?: (number | string | Long);
  'estimatedDraftTokens'?: (number | string | Long);
  'fitsFullTranscript'?: (boolean);
  'overflowTokens'?: (number | string | Long);
}

export interface ContinuationBudget__Output {
  'known': (boolean);
  'contextWindowTokens': (string);
  'availableInputTokens': (string);
  'estimatedFullTokens': (string);
  'estimatedDraftTokens': (string);
  'fitsFullTranscript': (boolean);
  'overflowTokens': (string);
}
