// Original file: proto/verdor/core/v1/plugin.proto

import type { ExternalPluginEcosystem as _verdor_core_v1_ExternalPluginEcosystem, ExternalPluginEcosystem__Output as _verdor_core_v1_ExternalPluginEcosystem__Output } from '../../../verdor/core/v1/ExternalPluginEcosystem';
import type { ExternalPluginSourceKind as _verdor_core_v1_ExternalPluginSourceKind, ExternalPluginSourceKind__Output as _verdor_core_v1_ExternalPluginSourceKind__Output } from '../../../verdor/core/v1/ExternalPluginSourceKind';
import type { ImportCompatibilityItem as _verdor_core_v1_ImportCompatibilityItem, ImportCompatibilityItem__Output as _verdor_core_v1_ImportCompatibilityItem__Output } from '../../../verdor/core/v1/ImportCompatibilityItem';
import type { ImportEnvRequirement as _verdor_core_v1_ImportEnvRequirement, ImportEnvRequirement__Output as _verdor_core_v1_ImportEnvRequirement__Output } from '../../../verdor/core/v1/ImportEnvRequirement';
import type { ExternalMcpServerPreview as _verdor_core_v1_ExternalMcpServerPreview, ExternalMcpServerPreview__Output as _verdor_core_v1_ExternalMcpServerPreview__Output } from '../../../verdor/core/v1/ExternalMcpServerPreview';
import type { ExternalPluginCandidate as _verdor_core_v1_ExternalPluginCandidate, ExternalPluginCandidate__Output as _verdor_core_v1_ExternalPluginCandidate__Output } from '../../../verdor/core/v1/ExternalPluginCandidate';

export interface ExternalPluginInspection {
  'ecosystem'?: (_verdor_core_v1_ExternalPluginEcosystem);
  'sourceKind'?: (_verdor_core_v1_ExternalPluginSourceKind);
  'suggestedPluginId'?: (string);
  'displayName'?: (string);
  'version'?: (string);
  'description'?: (string);
  'externalKey'?: (string);
  'marketplaceName'?: (string);
  'sourceLocation'?: (string);
  'sourceRevision'?: (string);
  'compatibility'?: (_verdor_core_v1_ImportCompatibilityItem)[];
  'envRequirements'?: (_verdor_core_v1_ImportEnvRequirement)[];
  'mcpServers'?: (_verdor_core_v1_ExternalMcpServerPreview)[];
  'requiresExecutionApproval'?: (boolean);
  'approvalSummary'?: (string);
  'marketplaceEntries'?: (_verdor_core_v1_ExternalPluginCandidate)[];
}

export interface ExternalPluginInspection__Output {
  'ecosystem': (_verdor_core_v1_ExternalPluginEcosystem__Output);
  'sourceKind': (_verdor_core_v1_ExternalPluginSourceKind__Output);
  'suggestedPluginId': (string);
  'displayName': (string);
  'version': (string);
  'description': (string);
  'externalKey': (string);
  'marketplaceName': (string);
  'sourceLocation': (string);
  'sourceRevision': (string);
  'compatibility': (_verdor_core_v1_ImportCompatibilityItem__Output)[];
  'envRequirements': (_verdor_core_v1_ImportEnvRequirement__Output)[];
  'mcpServers': (_verdor_core_v1_ExternalMcpServerPreview__Output)[];
  'requiresExecutionApproval': (boolean);
  'approvalSummary': (string);
  'marketplaceEntries': (_verdor_core_v1_ExternalPluginCandidate__Output)[];
}
