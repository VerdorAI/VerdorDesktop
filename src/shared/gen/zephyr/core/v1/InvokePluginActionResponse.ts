// Original file: proto/zephyr/core/v1/plugin.proto

import type { PluginViewPatch as _zephyr_core_v1_PluginViewPatch, PluginViewPatch__Output as _zephyr_core_v1_PluginViewPatch__Output } from '../../../zephyr/core/v1/PluginViewPatch';
import type { PluginViewDocument as _zephyr_core_v1_PluginViewDocument, PluginViewDocument__Output as _zephyr_core_v1_PluginViewDocument__Output } from '../../../zephyr/core/v1/PluginViewDocument';

export interface InvokePluginActionResponse {
  'ok'?: (boolean);
  'resultJson'?: (string);
  'errorMessage'?: (string);
  'patches'?: (_zephyr_core_v1_PluginViewPatch)[];
  'updatedDocument'?: (_zephyr_core_v1_PluginViewDocument | null);
  'composeQuote'?: (string);
  'openSheet'?: (boolean);
  'closeSheet'?: (boolean);
  'focusItemId'?: (string);
}

export interface InvokePluginActionResponse__Output {
  'ok': (boolean);
  'resultJson': (string);
  'errorMessage': (string);
  'patches': (_zephyr_core_v1_PluginViewPatch__Output)[];
  'updatedDocument': (_zephyr_core_v1_PluginViewDocument__Output | null);
  'composeQuote': (string);
  'openSheet': (boolean);
  'closeSheet': (boolean);
  'focusItemId': (string);
}
