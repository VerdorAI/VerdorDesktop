// Original file: proto/verdor/core/v1/plugin.proto

import type { ExternalPluginEcosystem as _verdor_core_v1_ExternalPluginEcosystem, ExternalPluginEcosystem__Output as _verdor_core_v1_ExternalPluginEcosystem__Output } from '../../../verdor/core/v1/ExternalPluginEcosystem';
import type { ExternalPluginSourceKind as _verdor_core_v1_ExternalPluginSourceKind, ExternalPluginSourceKind__Output as _verdor_core_v1_ExternalPluginSourceKind__Output } from '../../../verdor/core/v1/ExternalPluginSourceKind';
import type { Long } from '@grpc/proto-loader';

export interface ImportedPluginOrigin {
  'ecosystem'?: (_verdor_core_v1_ExternalPluginEcosystem);
  'sourceKind'?: (_verdor_core_v1_ExternalPluginSourceKind);
  'externalKey'?: (string);
  'marketplaceName'?: (string);
  'sourceLocation'?: (string);
  'installedVersion'?: (string);
  'sourceRevision'?: (string);
  'importedUnixMs'?: (number | string | Long);
}

export interface ImportedPluginOrigin__Output {
  'ecosystem': (_verdor_core_v1_ExternalPluginEcosystem__Output);
  'sourceKind': (_verdor_core_v1_ExternalPluginSourceKind__Output);
  'externalKey': (string);
  'marketplaceName': (string);
  'sourceLocation': (string);
  'installedVersion': (string);
  'sourceRevision': (string);
  'importedUnixMs': (string);
}
