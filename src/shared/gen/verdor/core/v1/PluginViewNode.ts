// Original file: proto/verdor/core/v1/plugin.proto

import type { PluginViewNode as _verdor_core_v1_PluginViewNode, PluginViewNode__Output as _verdor_core_v1_PluginViewNode__Output } from '../../../verdor/core/v1/PluginViewNode';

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
  'children'?: (_verdor_core_v1_PluginViewNode)[];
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
  'children': (_verdor_core_v1_PluginViewNode__Output)[];
}
