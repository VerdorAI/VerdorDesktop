// Original file: proto/zephyr/core/v1/notice.proto

import type { PluginViewPatch as _zephyr_core_v1_PluginViewPatch, PluginViewPatch__Output as _zephyr_core_v1_PluginViewPatch__Output } from '../../../zephyr/core/v1/PluginViewPatch';

export interface PluginViewPatchedNotice {
  'pluginId'?: (string);
  'workspaceRoot'?: (string);
  'viewId'?: (string);
  'patches'?: (_zephyr_core_v1_PluginViewPatch)[];
}

export interface PluginViewPatchedNotice__Output {
  'pluginId': (string);
  'workspaceRoot': (string);
  'viewId': (string);
  'patches': (_zephyr_core_v1_PluginViewPatch__Output)[];
}
