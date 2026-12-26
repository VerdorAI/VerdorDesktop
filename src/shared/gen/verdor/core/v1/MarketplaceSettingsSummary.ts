// Original file: proto/verdor/core/v1/config.proto

import type { LocalMarketProvidersSummary as _verdor_core_v1_LocalMarketProvidersSummary, LocalMarketProvidersSummary__Output as _verdor_core_v1_LocalMarketProvidersSummary__Output } from '../../../verdor/core/v1/LocalMarketProvidersSummary';
import type { EcosystemDiscoveryFlags as _verdor_core_v1_EcosystemDiscoveryFlags, EcosystemDiscoveryFlags__Output as _verdor_core_v1_EcosystemDiscoveryFlags__Output } from '../../../verdor/core/v1/EcosystemDiscoveryFlags';
import type { MarketplaceLiveMetrics as _verdor_core_v1_MarketplaceLiveMetrics, MarketplaceLiveMetrics__Output as _verdor_core_v1_MarketplaceLiveMetrics__Output } from '../../../verdor/core/v1/MarketplaceLiveMetrics';

export interface MarketplaceSettingsSummary {
  'pluginsEnabled'?: (boolean);
  'autoUseGlobal'?: (boolean);
  'discoveryTrustMode'?: (string);
  'autoDiscoverWorkspace'?: (boolean);
  'builtinMarketEnabled'?: (boolean);
  'autoLocalMarkets'?: (boolean);
  'localMarketProviders'?: (_verdor_core_v1_LocalMarketProvidersSummary | null);
  'autoCheckUpdates'?: (boolean);
  'agentsEcosystem'?: (_verdor_core_v1_EcosystemDiscoveryFlags | null);
  'claudeEcosystem'?: (_verdor_core_v1_EcosystemDiscoveryFlags | null);
  'codexEcosystem'?: (_verdor_core_v1_EcosystemDiscoveryFlags | null);
  'customDiscoveryDirs'?: (string)[];
  'liveMetrics'?: (_verdor_core_v1_MarketplaceLiveMetrics | null);
}

export interface MarketplaceSettingsSummary__Output {
  'pluginsEnabled': (boolean);
  'autoUseGlobal': (boolean);
  'discoveryTrustMode': (string);
  'autoDiscoverWorkspace': (boolean);
  'builtinMarketEnabled': (boolean);
  'autoLocalMarkets': (boolean);
  'localMarketProviders': (_verdor_core_v1_LocalMarketProvidersSummary__Output | null);
  'autoCheckUpdates': (boolean);
  'agentsEcosystem': (_verdor_core_v1_EcosystemDiscoveryFlags__Output | null);
  'claudeEcosystem': (_verdor_core_v1_EcosystemDiscoveryFlags__Output | null);
  'codexEcosystem': (_verdor_core_v1_EcosystemDiscoveryFlags__Output | null);
  'customDiscoveryDirs': (string)[];
  'liveMetrics': (_verdor_core_v1_MarketplaceLiveMetrics__Output | null);
}
