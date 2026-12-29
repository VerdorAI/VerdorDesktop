// Original file: proto/verdor/core/v1/native_tool.proto

import type { PluginToolActionKind as _verdor_core_v1_PluginToolActionKind, PluginToolActionKind__Output as _verdor_core_v1_PluginToolActionKind__Output } from '../../../verdor/core/v1/PluginToolActionKind';

export interface PluginToolAction {
  'id'?: (string);
  'label'?: (string);
  'icon'?: (string);
  'tone'?: (string);
  'kind'?: (_verdor_core_v1_PluginToolActionKind);
  'targetId'?: (string);
  'payloadJson'?: (string);
  'requiresConfirmation'?: (boolean);
}

export interface PluginToolAction__Output {
  'id': (string);
  'label': (string);
  'icon': (string);
  'tone': (string);
  'kind': (_verdor_core_v1_PluginToolActionKind__Output);
  'targetId': (string);
  'payloadJson': (string);
  'requiresConfirmation': (boolean);
}
