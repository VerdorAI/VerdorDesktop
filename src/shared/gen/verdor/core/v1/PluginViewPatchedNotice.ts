// Original file: proto/verdor/core/v1/notice.proto

import type { PluginViewPatch as _verdor_core_v1_PluginViewPatch, PluginViewPatch__Output as _verdor_core_v1_PluginViewPatch__Output } from '../../../verdor/core/v1/PluginViewPatch';

export interface PluginViewPatchedNotice {
  'pluginId'?: (string);
  'workspaceRoot'?: (string);
  'viewId'?: (string);
  'patches'?: (_verdor_core_v1_PluginViewPatch)[];
}

export interface PluginViewPatchedNotice__Output {
  'pluginId': (string);
  'workspaceRoot': (string);
  'viewId': (string);
  'patches': (_verdor_core_v1_PluginViewPatch__Output)[];
}
