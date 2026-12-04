// Original file: proto/verdor/core/v1/plugin.proto

import type { ExternalPluginSourceKind as _verdor_core_v1_ExternalPluginSourceKind, ExternalPluginSourceKind__Output as _verdor_core_v1_ExternalPluginSourceKind__Output } from '../../../verdor/core/v1/ExternalPluginSourceKind';

export interface InspectExternalPluginRequest {
  'sourceKind'?: (_verdor_core_v1_ExternalPluginSourceKind);
  'location'?: (string);
  'pluginSelector'?: (string);
}

export interface InspectExternalPluginRequest__Output {
  'sourceKind': (_verdor_core_v1_ExternalPluginSourceKind__Output);
  'location': (string);
  'pluginSelector': (string);
}
