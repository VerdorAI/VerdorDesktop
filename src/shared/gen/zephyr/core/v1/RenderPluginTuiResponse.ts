// Original file: proto/zephyr/core/v1/plugin.proto

import type { PluginTuiDirtyRow as _zephyr_core_v1_PluginTuiDirtyRow, PluginTuiDirtyRow__Output as _zephyr_core_v1_PluginTuiDirtyRow__Output } from '../../../zephyr/core/v1/PluginTuiDirtyRow';
import type { Long } from '@grpc/proto-loader';

export interface RenderPluginTuiResponse {
  'frameRev'?: (number | string | Long);
  'ansiFrame'?: (string);
  'dirtyRows'?: (_zephyr_core_v1_PluginTuiDirtyRow)[];
  'closeRequested'?: (boolean);
  'composeQuote'?: (string);
}

export interface RenderPluginTuiResponse__Output {
  'frameRev': (string);
  'ansiFrame': (string);
  'dirtyRows': (_zephyr_core_v1_PluginTuiDirtyRow__Output)[];
  'closeRequested': (boolean);
  'composeQuote': (string);
}
