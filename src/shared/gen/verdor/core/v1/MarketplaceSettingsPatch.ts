// Original file: proto/verdor/core/v1/config.proto

import type { LocalMarketProvidersPatch as _verdor_core_v1_LocalMarketProvidersPatch, LocalMarketProvidersPatch__Output as _verdor_core_v1_LocalMarketProvidersPatch__Output } from '../../../verdor/core/v1/LocalMarketProvidersPatch';
import type { EcosystemDiscoveryFlagsPatch as _verdor_core_v1_EcosystemDiscoveryFlagsPatch, EcosystemDiscoveryFlagsPatch__Output as _verdor_core_v1_EcosystemDiscoveryFlagsPatch__Output } from '../../../verdor/core/v1/EcosystemDiscoveryFlagsPatch';
import type { CustomDiscoveryDirs as _verdor_core_v1_CustomDiscoveryDirs, CustomDiscoveryDirs__Output as _verdor_core_v1_CustomDiscoveryDirs__Output } from '../../../verdor/core/v1/CustomDiscoveryDirs';

export interface MarketplaceSettingsPatch {
  'pluginsEnabled'?: (boolean);
  'autoUseGlobal'?: (boolean);
  'discoveryTrustMode'?: (string);
  'autoDiscoverWorkspace'?: (boolean);
  'builtinMarketEnabled'?: (boolean);
  'autoLocalMarkets'?: (boolean);
  'localMarketProviders'?: (_verdor_core_v1_LocalMarketProvidersPatch | null);
  'autoCheckUpdates'?: (boolean);
  'agentsEcosystem'?: (_verdor_core_v1_EcosystemDiscoveryFlagsPatch | null);
  'claudeEcosystem'?: (_verdor_core_v1_EcosystemDiscoveryFlagsPatch | null);
  'codexEcosystem'?: (_verdor_core_v1_EcosystemDiscoveryFlagsPatch | null);
  'customDiscoveryDirs'?: (_verdor_core_v1_CustomDiscoveryDirs | null);
  '_pluginsEnabled'?: "pluginsEnabled";
  '_autoUseGlobal'?: "autoUseGlobal";
  '_discoveryTrustMode'?: "discoveryTrustMode";
  '_autoDiscoverWorkspace'?: "autoDiscoverWorkspace";
  '_builtinMarketEnabled'?: "builtinMarketEnabled";
  '_autoLocalMarkets'?: "autoLocalMarkets";
  '_autoCheckUpdates'?: "autoCheckUpdates";
}

export interface MarketplaceSettingsPatch__Output {
  'pluginsEnabled'?: (boolean);
  'autoUseGlobal'?: (boolean);
  'discoveryTrustMode'?: (string);
  'autoDiscoverWorkspace'?: (boolean);
  'builtinMarketEnabled'?: (boolean);
  'autoLocalMarkets'?: (boolean);
  'localMarketProviders': (_verdor_core_v1_LocalMarketProvidersPatch__Output | null);
  'autoCheckUpdates'?: (boolean);
  'agentsEcosystem': (_verdor_core_v1_EcosystemDiscoveryFlagsPatch__Output | null);
  'claudeEcosystem': (_verdor_core_v1_EcosystemDiscoveryFlagsPatch__Output | null);
  'codexEcosystem': (_verdor_core_v1_EcosystemDiscoveryFlagsPatch__Output | null);
  'customDiscoveryDirs': (_verdor_core_v1_CustomDiscoveryDirs__Output | null);
  '_pluginsEnabled'?: "pluginsEnabled";
  '_autoUseGlobal'?: "autoUseGlobal";
  '_discoveryTrustMode'?: "discoveryTrustMode";
  '_autoDiscoverWorkspace'?: "autoDiscoverWorkspace";
  '_builtinMarketEnabled'?: "builtinMarketEnabled";
  '_autoLocalMarkets'?: "autoLocalMarkets";
  '_autoCheckUpdates'?: "autoCheckUpdates";
}
