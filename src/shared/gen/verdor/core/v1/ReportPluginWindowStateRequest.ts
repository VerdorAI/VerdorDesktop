// Original file: proto/verdor/core/v1/plugin.proto

import type { PluginOpenWindowInstance as _verdor_core_v1_PluginOpenWindowInstance, PluginOpenWindowInstance__Output as _verdor_core_v1_PluginOpenWindowInstance__Output } from '../../../verdor/core/v1/PluginOpenWindowInstance';

export interface ReportPluginWindowStateRequest {
  'clientId'?: (string);
  'pluginId'?: (string);
  'workspaceRoot'?: (string);
  'windows'?: (_verdor_core_v1_PluginOpenWindowInstance)[];
}

export interface ReportPluginWindowStateRequest__Output {
  'clientId': (string);
  'pluginId': (string);
  'workspaceRoot': (string);
  'windows': (_verdor_core_v1_PluginOpenWindowInstance__Output)[];
}
