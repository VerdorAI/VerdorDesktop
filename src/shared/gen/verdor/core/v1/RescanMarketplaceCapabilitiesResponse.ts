// Original file: proto/verdor/core/v1/plugin.proto

import type { MarketplaceLiveMetrics as _verdor_core_v1_MarketplaceLiveMetrics, MarketplaceLiveMetrics__Output as _verdor_core_v1_MarketplaceLiveMetrics__Output } from '../../../verdor/core/v1/MarketplaceLiveMetrics';

export interface RescanMarketplaceCapabilitiesResponse {
  'liveMetrics'?: (_verdor_core_v1_MarketplaceLiveMetrics | null);
  'warnings'?: (string)[];
}

export interface RescanMarketplaceCapabilitiesResponse__Output {
  'liveMetrics': (_verdor_core_v1_MarketplaceLiveMetrics__Output | null);
  'warnings': (string)[];
}
