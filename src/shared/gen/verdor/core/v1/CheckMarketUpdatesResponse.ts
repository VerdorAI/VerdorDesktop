// Original file: proto/verdor/core/v1/plugin.proto

import type { MarketUpdateEntry as _verdor_core_v1_MarketUpdateEntry, MarketUpdateEntry__Output as _verdor_core_v1_MarketUpdateEntry__Output } from '../../../verdor/core/v1/MarketUpdateEntry';

export interface CheckMarketUpdatesResponse {
  'updates'?: (_verdor_core_v1_MarketUpdateEntry)[];
  'warnings'?: (string)[];
}

export interface CheckMarketUpdatesResponse__Output {
  'updates': (_verdor_core_v1_MarketUpdateEntry__Output)[];
  'warnings': (string)[];
}
