// Original file: proto/verdor/core/v1/session.proto

import type { ContextBreakdownMode as _verdor_core_v1_ContextBreakdownMode, ContextBreakdownMode__Output as _verdor_core_v1_ContextBreakdownMode__Output } from '../../../verdor/core/v1/ContextBreakdownMode';
import type { ContextCategoryBreakdown as _verdor_core_v1_ContextCategoryBreakdown, ContextCategoryBreakdown__Output as _verdor_core_v1_ContextCategoryBreakdown__Output } from '../../../verdor/core/v1/ContextCategoryBreakdown';
import type { Long } from '@grpc/proto-loader';

export interface ContextCompositionBreakdown {
  'mode'?: (_verdor_core_v1_ContextBreakdownMode);
  'anchoredTotalTokens'?: (number | string | Long);
  'rawEstimatedTokens'?: (number | string | Long);
  'categories'?: (_verdor_core_v1_ContextCategoryBreakdown)[];
}

export interface ContextCompositionBreakdown__Output {
  'mode': (_verdor_core_v1_ContextBreakdownMode__Output);
  'anchoredTotalTokens': (string);
  'rawEstimatedTokens': (string);
  'categories': (_verdor_core_v1_ContextCategoryBreakdown__Output)[];
}
