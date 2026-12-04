// Original file: proto/verdor/core/v1/plugin.proto

import type { ExternalPluginSourceKind as _verdor_core_v1_ExternalPluginSourceKind, ExternalPluginSourceKind__Output as _verdor_core_v1_ExternalPluginSourceKind__Output } from '../../../verdor/core/v1/ExternalPluginSourceKind';

export interface InstallExternalPluginRequest {
  'sourceKind'?: (_verdor_core_v1_ExternalPluginSourceKind);
  'location'?: (string);
  'pluginSelector'?: (string);
  'pluginId'?: (string);
  'envValues'?: ({[key: string]: string});
  'approveExecution'?: (boolean);
  'overwriteExisting'?: (boolean);
}

export interface InstallExternalPluginRequest__Output {
  'sourceKind': (_verdor_core_v1_ExternalPluginSourceKind__Output);
  'location': (string);
  'pluginSelector': (string);
  'pluginId': (string);
  'envValues': ({[key: string]: string});
  'approveExecution': (boolean);
  'overwriteExisting': (boolean);
}
