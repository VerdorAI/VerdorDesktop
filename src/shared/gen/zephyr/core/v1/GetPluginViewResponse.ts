// Original file: proto/zephyr/core/v1/plugin.proto

import type { PluginViewDocument as _zephyr_core_v1_PluginViewDocument, PluginViewDocument__Output as _zephyr_core_v1_PluginViewDocument__Output } from '../../../zephyr/core/v1/PluginViewDocument';
import type { PluginViewPatch as _zephyr_core_v1_PluginViewPatch, PluginViewPatch__Output as _zephyr_core_v1_PluginViewPatch__Output } from '../../../zephyr/core/v1/PluginViewPatch';

export interface GetPluginViewResponse {
  'notModified'?: (boolean);
  'layoutUnchanged'?: (boolean);
  'document'?: (_zephyr_core_v1_PluginViewDocument | null);
  'patches'?: (_zephyr_core_v1_PluginViewPatch)[];
}

export interface GetPluginViewResponse__Output {
  'notModified': (boolean);
  'layoutUnchanged': (boolean);
  'document': (_zephyr_core_v1_PluginViewDocument__Output | null);
  'patches': (_zephyr_core_v1_PluginViewPatch__Output)[];
}
