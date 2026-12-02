// Original file: proto/zephyr/core/v1/notice.proto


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
}
