// Original file: proto/zephyr/core/v1/plugin.proto

import type { PluginInfo as _zephyr_core_v1_PluginInfo, PluginInfo__Output as _zephyr_core_v1_PluginInfo__Output } from '../../../zephyr/core/v1/PluginInfo';

export interface ListPluginsResponse {
  'plugins'?: (_zephyr_core_v1_PluginInfo)[];
  'pluginsEnabled'?: (boolean);
}

export interface ListPluginsResponse__Output {
  'plugins': (_zephyr_core_v1_PluginInfo__Output)[];
  'pluginsEnabled': (boolean);
}
