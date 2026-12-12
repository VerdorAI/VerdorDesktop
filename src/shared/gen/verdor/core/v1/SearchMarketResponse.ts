// Original file: proto/verdor/core/v1/plugin.proto

import type { MarketListingSummary as _verdor_core_v1_MarketListingSummary, MarketListingSummary__Output as _verdor_core_v1_MarketListingSummary__Output } from '../../../verdor/core/v1/MarketListingSummary';

export interface SearchMarketResponse {
  'items'?: (_verdor_core_v1_MarketListingSummary)[];
  'nextCursor'?: (string);
  'totalEstimate'?: (number);
  'warnings'?: (string)[];
}

export interface SearchMarketResponse__Output {
  'items': (_verdor_core_v1_MarketListingSummary__Output)[];
  'nextCursor': (string);
  'totalEstimate': (number);
  'warnings': (string)[];
}
