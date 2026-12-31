// Original file: proto/verdor/core/v1/notice.proto

import type { PluginUiNavigateTarget as _verdor_core_v1_PluginUiNavigateTarget, PluginUiNavigateTarget__Output as _verdor_core_v1_PluginUiNavigateTarget__Output } from '../../../verdor/core/v1/PluginUiNavigateTarget';

export interface PluginUiEffectNotice {
  'pluginId'?: (string);
  'workspaceRoot'?: (string);
  'viewId'?: (string);
  'openTab'?: (boolean);
  'openSheet'?: (boolean);
  'closeSheet'?: (boolean);
  'refreshView'?: (boolean);
  'focusItemId'?: (string);
  'toastMessage'?: (string);
  'toastLevel'?: (string);
  'navigateTarget'?: (_verdor_core_v1_PluginUiNavigateTarget | null);
  'refreshBoardStatus'?: (boolean);
  'sessionId'?: (string);
  'refreshActivation'?: (boolean);
}

export interface PluginUiEffectNotice__Output {
  'pluginId': (string);
  'workspaceRoot': (string);
  'viewId': (string);
  'openTab': (boolean);
  'openSheet': (boolean);
  'closeSheet': (boolean);
  'refreshView': (boolean);
  'focusItemId': (string);
  'toastMessage': (string);
  'toastLevel': (string);
  'navigateTarget': (_verdor_core_v1_PluginUiNavigateTarget__Output | null);
  'refreshBoardStatus': (boolean);
  'sessionId': (string);
  'refreshActivation': (boolean);
}
