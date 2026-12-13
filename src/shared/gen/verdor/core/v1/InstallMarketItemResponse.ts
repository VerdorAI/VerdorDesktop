// Original file: proto/verdor/core/v1/plugin.proto

import type { PluginInfo as _verdor_core_v1_PluginInfo, PluginInfo__Output as _verdor_core_v1_PluginInfo__Output } from '../../../verdor/core/v1/PluginInfo';
import type { MarketInspection as _verdor_core_v1_MarketInspection, MarketInspection__Output as _verdor_core_v1_MarketInspection__Output } from '../../../verdor/core/v1/MarketInspection';

export interface InstallMarketItemResponse {
  'plugin'?: (_verdor_core_v1_PluginInfo | null);
  'inspection'?: (_verdor_core_v1_MarketInspection | null);
}

export interface InstallMarketItemResponse__Output {
  'plugin': (_verdor_core_v1_PluginInfo__Output | null);
  'inspection': (_verdor_core_v1_MarketInspection__Output | null);
}
