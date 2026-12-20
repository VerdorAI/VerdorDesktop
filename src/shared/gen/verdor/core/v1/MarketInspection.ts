// Original file: proto/verdor/core/v1/plugin.proto

import type { MarketArtifactSpec as _verdor_core_v1_MarketArtifactSpec, MarketArtifactSpec__Output as _verdor_core_v1_MarketArtifactSpec__Output } from '../../../verdor/core/v1/MarketArtifactSpec';
import type { ImportEnvRequirement as _verdor_core_v1_ImportEnvRequirement, ImportEnvRequirement__Output as _verdor_core_v1_ImportEnvRequirement__Output } from '../../../verdor/core/v1/ImportEnvRequirement';
import type { ExternalMcpServerPreview as _verdor_core_v1_ExternalMcpServerPreview, ExternalMcpServerPreview__Output as _verdor_core_v1_ExternalMcpServerPreview__Output } from '../../../verdor/core/v1/ExternalMcpServerPreview';
import type { PluginBundleComponent as _verdor_core_v1_PluginBundleComponent, PluginBundleComponent__Output as _verdor_core_v1_PluginBundleComponent__Output } from '../../../verdor/core/v1/PluginBundleComponent';

export interface MarketInspection {
  'sourceId'?: (string);
  'listingId'?: (string);
  'suggestedPluginId'?: (string);
  'displayName'?: (string);
  'section'?: (string);
  'kind'?: (string);
  'version'?: (string);
  'trustTier'?: (string);
  'verificationBadge'?: (string);
  'selectedArtifact'?: (_verdor_core_v1_MarketArtifactSpec | null);
  'permissions'?: (string)[];
  'abilitiesProvides'?: (string)[];
  'envRequirements'?: (_verdor_core_v1_ImportEnvRequirement)[];
  'mcpServers'?: (_verdor_core_v1_ExternalMcpServerPreview)[];
  'requiresExecutionApproval'?: (boolean);
  'compatWarnings'?: (string)[];
  'idConflict'?: (boolean);
  'existingPluginId'?: (string);
  'bundleComponents'?: (_verdor_core_v1_PluginBundleComponent)[];
  'ecosystem'?: (string);
}

export interface MarketInspection__Output {
  'sourceId': (string);
  'listingId': (string);
  'suggestedPluginId': (string);
  'displayName': (string);
  'section': (string);
  'kind': (string);
  'version': (string);
  'trustTier': (string);
  'verificationBadge': (string);
  'selectedArtifact': (_verdor_core_v1_MarketArtifactSpec__Output | null);
  'permissions': (string)[];
  'abilitiesProvides': (string)[];
  'envRequirements': (_verdor_core_v1_ImportEnvRequirement__Output)[];
  'mcpServers': (_verdor_core_v1_ExternalMcpServerPreview__Output)[];
  'requiresExecutionApproval': (boolean);
  'compatWarnings': (string)[];
  'idConflict': (boolean);
  'existingPluginId': (string);
  'bundleComponents': (_verdor_core_v1_PluginBundleComponent__Output)[];
  'ecosystem': (string);
}
