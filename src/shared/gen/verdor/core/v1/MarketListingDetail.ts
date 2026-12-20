// Original file: proto/verdor/core/v1/plugin.proto

import type { MarketListingSummary as _verdor_core_v1_MarketListingSummary, MarketListingSummary__Output as _verdor_core_v1_MarketListingSummary__Output } from '../../../verdor/core/v1/MarketListingSummary';
import type { MarketVersionSpec as _verdor_core_v1_MarketVersionSpec, MarketVersionSpec__Output as _verdor_core_v1_MarketVersionSpec__Output } from '../../../verdor/core/v1/MarketVersionSpec';
import type { ExternalMcpServerPreview as _verdor_core_v1_ExternalMcpServerPreview, ExternalMcpServerPreview__Output as _verdor_core_v1_ExternalMcpServerPreview__Output } from '../../../verdor/core/v1/ExternalMcpServerPreview';
import type { ImportEnvRequirement as _verdor_core_v1_ImportEnvRequirement, ImportEnvRequirement__Output as _verdor_core_v1_ImportEnvRequirement__Output } from '../../../verdor/core/v1/ImportEnvRequirement';
import type { PluginBundleComponent as _verdor_core_v1_PluginBundleComponent, PluginBundleComponent__Output as _verdor_core_v1_PluginBundleComponent__Output } from '../../../verdor/core/v1/PluginBundleComponent';

export interface MarketListingDetail {
  'summary'?: (_verdor_core_v1_MarketListingSummary | null);
  'overviewMarkdown'?: (string);
  'license'?: (string);
  'homepage'?: (string);
  'repository'?: (string);
  'abilitiesProvides'?: (string)[];
  'abilitiesUses'?: (string)[];
  'permissions'?: (string)[];
  'versions'?: (_verdor_core_v1_MarketVersionSpec)[];
  'mcpServers'?: (_verdor_core_v1_ExternalMcpServerPreview)[];
  'envRequirements'?: (_verdor_core_v1_ImportEnvRequirement)[];
  'advisorySeverity'?: (string);
  'advisoryReason'?: (string);
  'bundleComponents'?: (_verdor_core_v1_PluginBundleComponent)[];
  'ecosystem'?: (string);
  'marketplaceName'?: (string);
}

export interface MarketListingDetail__Output {
  'summary': (_verdor_core_v1_MarketListingSummary__Output | null);
  'overviewMarkdown': (string);
  'license': (string);
  'homepage': (string);
  'repository': (string);
  'abilitiesProvides': (string)[];
  'abilitiesUses': (string)[];
  'permissions': (string)[];
  'versions': (_verdor_core_v1_MarketVersionSpec__Output)[];
  'mcpServers': (_verdor_core_v1_ExternalMcpServerPreview__Output)[];
  'envRequirements': (_verdor_core_v1_ImportEnvRequirement__Output)[];
  'advisorySeverity': (string);
  'advisoryReason': (string);
  'bundleComponents': (_verdor_core_v1_PluginBundleComponent__Output)[];
  'ecosystem': (string);
  'marketplaceName': (string);
}
