// Original file: proto/verdor/core/v1/plugin.proto

import type { PluginRegisteredView as _verdor_core_v1_PluginRegisteredView, PluginRegisteredView__Output as _verdor_core_v1_PluginRegisteredView__Output } from '../../../verdor/core/v1/PluginRegisteredView';
import type { PluginSurfaceActivationInfo as _verdor_core_v1_PluginSurfaceActivationInfo, PluginSurfaceActivationInfo__Output as _verdor_core_v1_PluginSurfaceActivationInfo__Output } from '../../../verdor/core/v1/PluginSurfaceActivationInfo';

export interface PluginRightSideInfo {
  'register'?: (boolean);
  'title'?: (string);
  'icon'?: (string);
  'uiMode'?: (string);
  'entry'?: (string);
  'sheetEnabled'?: (boolean);
  'sheetPolicy'?: (string);
  'defaultWidthRatio'?: (number | string);
  'mobileFallback'?: (string);
  'tuiFallback'?: (string);
  'chromeMode'?: (string);
  'keepAlive'?: (boolean);
  'registeredViews'?: (_verdor_core_v1_PluginRegisteredView)[];
  'activation'?: (_verdor_core_v1_PluginSurfaceActivationInfo | null);
}

export interface PluginRightSideInfo__Output {
  'register': (boolean);
  'title': (string);
  'icon': (string);
  'uiMode': (string);
  'entry': (string);
  'sheetEnabled': (boolean);
  'sheetPolicy': (string);
  'defaultWidthRatio': (number);
  'mobileFallback': (string);
  'tuiFallback': (string);
  'chromeMode': (string);
  'keepAlive': (boolean);
  'registeredViews': (_verdor_core_v1_PluginRegisteredView__Output)[];
  'activation': (_verdor_core_v1_PluginSurfaceActivationInfo__Output | null);
}
