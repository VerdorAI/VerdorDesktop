// Original file: proto/verdor/core/v1/notice.proto

import type { PluginWindowSummary as _verdor_core_v1_PluginWindowSummary, PluginWindowSummary__Output as _verdor_core_v1_PluginWindowSummary__Output } from '../../../verdor/core/v1/PluginWindowSummary';

export interface PluginWindowCommandNotice {
  'pluginId'?: (string);
  'workspaceRoot'?: (string);
  'sessionId'?: (string);
  'op'?: (string);
  'windowKey'?: (string);
  'preset'?: (string);
  'blueprintKey'?: (string);
  'title'?: (string);
  'viewId'?: (string);
  'entry'?: (string);
  'stateJson'?: (string);
  'preferredWidth'?: (number);
  'preferredHeight'?: (number);
  'alwaysOnTop'?: (boolean);
  'resizable'?: (boolean);
  'userInitiated'?: (boolean);
  'visible'?: (boolean);
  'summary'?: (_verdor_core_v1_PluginWindowSummary | null);
  'refreshView'?: (boolean);
  '_alwaysOnTop'?: "alwaysOnTop";
  '_resizable'?: "resizable";
  '_visible'?: "visible";
}

export interface PluginWindowCommandNotice__Output {
  'pluginId': (string);
  'workspaceRoot': (string);
  'sessionId': (string);
  'op': (string);
  'windowKey': (string);
  'preset': (string);
  'blueprintKey': (string);
  'title': (string);
  'viewId': (string);
  'entry': (string);
  'stateJson': (string);
  'preferredWidth': (number);
  'preferredHeight': (number);
  'alwaysOnTop'?: (boolean);
  'resizable'?: (boolean);
  'userInitiated': (boolean);
  'visible'?: (boolean);
  'summary': (_verdor_core_v1_PluginWindowSummary__Output | null);
  'refreshView': (boolean);
  '_alwaysOnTop'?: "alwaysOnTop";
  '_resizable'?: "resizable";
  '_visible'?: "visible";
}
