// Original file: proto/zephyr/core/v1/plugin.proto

import type { PluginViewNode as _zephyr_core_v1_PluginViewNode, PluginViewNode__Output as _zephyr_core_v1_PluginViewNode__Output } from '../../../zephyr/core/v1/PluginViewNode';
import type { Long } from '@grpc/proto-loader';

export interface PluginViewPatch {
  'dataRev'?: (number | string | Long);
  'targetNodeId'?: (string);
  'op'?: (string);
  'path'?: (string);
  'payloadJson'?: (string);
  'nextCursor'?: (string);
  'replacementNode'?: (_zephyr_core_v1_PluginViewNode | null);
}

export interface PluginViewPatch__Output {
  'dataRev': (string);
  'targetNodeId': (string);
  'op': (string);
  'path': (string);
  'payloadJson': (string);
  'nextCursor': (string);
  'replacementNode': (_zephyr_core_v1_PluginViewNode__Output | null);
}
