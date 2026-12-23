// Original file: proto/verdor/core/v1/plugin.proto

import type { PluginViewPatch as _verdor_core_v1_PluginViewPatch, PluginViewPatch__Output as _verdor_core_v1_PluginViewPatch__Output } from '../../../verdor/core/v1/PluginViewPatch';
import type { PluginViewDocument as _verdor_core_v1_PluginViewDocument, PluginViewDocument__Output as _verdor_core_v1_PluginViewDocument__Output } from '../../../verdor/core/v1/PluginViewDocument';

export interface InvokePluginActionResponse {
  'ok'?: (boolean);
  'resultJson'?: (string);
  'errorMessage'?: (string);
  'patches'?: (_verdor_core_v1_PluginViewPatch)[];
  'updatedDocument'?: (_verdor_core_v1_PluginViewDocument | null);
  'composeQuote'?: (string);
  'openSheet'?: (boolean);
  'closeSheet'?: (boolean);
  'focusItemId'?: (string);
  'errorReason'?: (string);
  'errorMetadata'?: ({[key: string]: string});
}

export interface InvokePluginActionResponse__Output {
  'ok': (boolean);
  'resultJson': (string);
  'errorMessage': (string);
  'patches': (_verdor_core_v1_PluginViewPatch__Output)[];
  'updatedDocument': (_verdor_core_v1_PluginViewDocument__Output | null);
  'composeQuote': (string);
  'openSheet': (boolean);
  'closeSheet': (boolean);
  'focusItemId': (string);
  'errorReason': (string);
  'errorMetadata': ({[key: string]: string});
}
