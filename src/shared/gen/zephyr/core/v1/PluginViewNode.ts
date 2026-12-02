// Original file: proto/zephyr/core/v1/plugin.proto

import type { PluginViewNode as _zephyr_core_v1_PluginViewNode, PluginViewNode__Output as _zephyr_core_v1_PluginViewNode__Output } from '../../../zephyr/core/v1/PluginViewNode';

export interface PluginViewNode {
  'id'?: (string);
  'kind'?: (string);
  'label'?: (string);
  'text'?: (string);
  'tone'?: (string);
  'surface'?: (string);
  'stateKey'?: (string);
  'visibleWhen'?: (string);
  'disabledWhen'?: (string);
  'actionId'?: (string);
  'actionKind'?: (string);
  'actionPayloadJson'?: (string);
  'propsJson'?: (string);
  'children'?: (_zephyr_core_v1_PluginViewNode)[];
}

export interface PluginViewNode__Output {
  'id': (string);
  'kind': (string);
  'label': (string);
  'text': (string);
  'tone': (string);
  'surface': (string);
  'stateKey': (string);
  'visibleWhen': (string);
  'disabledWhen': (string);
  'actionId': (string);
  'actionKind': (string);
  'actionPayloadJson': (string);
  'propsJson': (string);
  'children': (_zephyr_core_v1_PluginViewNode__Output)[];
}
