// Original file: proto/verdor/core/v1/plugin.proto

import type { PluginBoardStatusItem as _verdor_core_v1_PluginBoardStatusItem, PluginBoardStatusItem__Output as _verdor_core_v1_PluginBoardStatusItem__Output } from '../../../verdor/core/v1/PluginBoardStatusItem';

export interface UntrackPluginBoardStatusResponse {
  'ok'?: (boolean);
  'items'?: (_verdor_core_v1_PluginBoardStatusItem)[];
  'errorReason'?: (string);
  'errorMetadata'?: ({[key: string]: string});
}

export interface UntrackPluginBoardStatusResponse__Output {
  'ok': (boolean);
  'items': (_verdor_core_v1_PluginBoardStatusItem__Output)[];
  'errorReason': (string);
  'errorMetadata': ({[key: string]: string});
}
