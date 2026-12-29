// Original file: proto/verdor/core/v1/native_tool.proto

import type { PluginToolBadge as _verdor_core_v1_PluginToolBadge, PluginToolBadge__Output as _verdor_core_v1_PluginToolBadge__Output } from '../../../verdor/core/v1/PluginToolBadge';
import type { PluginToolField as _verdor_core_v1_PluginToolField, PluginToolField__Output as _verdor_core_v1_PluginToolField__Output } from '../../../verdor/core/v1/PluginToolField';
import type { PluginToolAction as _verdor_core_v1_PluginToolAction, PluginToolAction__Output as _verdor_core_v1_PluginToolAction__Output } from '../../../verdor/core/v1/PluginToolAction';

export interface PluginToolDetail {
  'pluginId'?: (string);
  'pluginDisplayName'?: (string);
  'toolName'?: (string);
  'requiresApproval'?: (boolean);
  'title'?: (string);
  'subtitle'?: (string);
  'icon'?: (string);
  'tone'?: (string);
  'badges'?: (_verdor_core_v1_PluginToolBadge)[];
  'fields'?: (_verdor_core_v1_PluginToolField)[];
  'actions'?: (_verdor_core_v1_PluginToolAction)[];
  'compactSduiTitle'?: (string);
  'compactSduiJson'?: (string);
  'hasLiveProgress'?: (boolean);
  'cardSchemaVersion'?: (number);
}

export interface PluginToolDetail__Output {
  'pluginId': (string);
  'pluginDisplayName': (string);
  'toolName': (string);
  'requiresApproval': (boolean);
  'title': (string);
  'subtitle': (string);
  'icon': (string);
  'tone': (string);
  'badges': (_verdor_core_v1_PluginToolBadge__Output)[];
  'fields': (_verdor_core_v1_PluginToolField__Output)[];
  'actions': (_verdor_core_v1_PluginToolAction__Output)[];
  'compactSduiTitle': (string);
  'compactSduiJson': (string);
  'hasLiveProgress': (boolean);
  'cardSchemaVersion': (number);
}
