// Original file: proto/verdor/core/v1/plugin.proto

import type { ExternalPluginEcosystem as _verdor_core_v1_ExternalPluginEcosystem, ExternalPluginEcosystem__Output as _verdor_core_v1_ExternalPluginEcosystem__Output } from '../../../verdor/core/v1/ExternalPluginEcosystem';
import type { ExternalPluginSourceKind as _verdor_core_v1_ExternalPluginSourceKind, ExternalPluginSourceKind__Output as _verdor_core_v1_ExternalPluginSourceKind__Output } from '../../../verdor/core/v1/ExternalPluginSourceKind';

export interface ExternalPluginCandidate {
  'ecosystem'?: (_verdor_core_v1_ExternalPluginEcosystem);
  'sourceKind'?: (_verdor_core_v1_ExternalPluginSourceKind);
  'externalKey'?: (string);
  'name'?: (string);
  'displayName'?: (string);
  'version'?: (string);
  'description'?: (string);
  'marketplaceName'?: (string);
  'sourceLocation'?: (string);
  'sourceRevision'?: (string);
  'enabledInOrigin'?: (boolean);
  'installedPluginId'?: (string);
  'installStatus'?: (string);
}

export interface ExternalPluginCandidate__Output {
  'ecosystem': (_verdor_core_v1_ExternalPluginEcosystem__Output);
  'sourceKind': (_verdor_core_v1_ExternalPluginSourceKind__Output);
  'externalKey': (string);
  'name': (string);
  'displayName': (string);
  'version': (string);
  'description': (string);
  'marketplaceName': (string);
  'sourceLocation': (string);
  'sourceRevision': (string);
  'enabledInOrigin': (boolean);
  'installedPluginId': (string);
  'installStatus': (string);
}
