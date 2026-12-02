// Original file: proto/zephyr/core/v1/plugin.proto

import type { PluginViewNode as _zephyr_core_v1_PluginViewNode, PluginViewNode__Output as _zephyr_core_v1_PluginViewNode__Output } from '../../../zephyr/core/v1/PluginViewNode';
import type { Long } from '@grpc/proto-loader';

export interface PluginViewDocument {
  'viewId'?: (string);
  'layoutHash'?: (string);
  'dataRev'?: (number | string | Long);
  'title'?: (string);
  'subtitle'?: (string);
  'stateJson'?: (string);
  'root'?: (_zephyr_core_v1_PluginViewNode | null);
  'footerActions'?: (_zephyr_core_v1_PluginViewNode)[];
}

export interface PluginViewDocument__Output {
  'viewId': (string);
  'layoutHash': (string);
  'dataRev': (string);
  'title': (string);
  'subtitle': (string);
  'stateJson': (string);
  'root': (_zephyr_core_v1_PluginViewNode__Output | null);
  'footerActions': (_zephyr_core_v1_PluginViewNode__Output)[];
}
