// Original file: proto/verdor/core/v1/plugin.proto

import type { PluginInfo as _verdor_core_v1_PluginInfo, PluginInfo__Output as _verdor_core_v1_PluginInfo__Output } from '../../../verdor/core/v1/PluginInfo';
import type { ExternalPluginInspection as _verdor_core_v1_ExternalPluginInspection, ExternalPluginInspection__Output as _verdor_core_v1_ExternalPluginInspection__Output } from '../../../verdor/core/v1/ExternalPluginInspection';

export interface UpdateImportedPluginResponse {
  'updateAvailable'?: (boolean);
  'updated'?: (boolean);
  'plugin'?: (_verdor_core_v1_PluginInfo | null);
  'inspection'?: (_verdor_core_v1_ExternalPluginInspection | null);
}

export interface UpdateImportedPluginResponse__Output {
  'updateAvailable': (boolean);
  'updated': (boolean);
  'plugin': (_verdor_core_v1_PluginInfo__Output | null);
  'inspection': (_verdor_core_v1_ExternalPluginInspection__Output | null);
}
