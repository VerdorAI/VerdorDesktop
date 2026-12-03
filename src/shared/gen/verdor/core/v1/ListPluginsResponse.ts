// Original file: proto/verdor/core/v1/plugin.proto

import type { PluginInfo as _verdor_core_v1_PluginInfo, PluginInfo__Output as _verdor_core_v1_PluginInfo__Output } from '../../../verdor/core/v1/PluginInfo';

export interface ListPluginsResponse {
  'plugins'?: (_verdor_core_v1_PluginInfo)[];
  'pluginsEnabled'?: (boolean);
}

export interface ListPluginsResponse__Output {
  'plugins': (_verdor_core_v1_PluginInfo__Output)[];
  'pluginsEnabled': (boolean);
}
