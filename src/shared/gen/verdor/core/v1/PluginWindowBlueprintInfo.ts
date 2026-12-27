// Original file: proto/verdor/core/v1/plugin.proto

import type { PluginWindowPopoverInfo as _verdor_core_v1_PluginWindowPopoverInfo, PluginWindowPopoverInfo__Output as _verdor_core_v1_PluginWindowPopoverInfo__Output } from '../../../verdor/core/v1/PluginWindowPopoverInfo';
import type { PluginWindowPlatformInfo as _verdor_core_v1_PluginWindowPlatformInfo, PluginWindowPlatformInfo__Output as _verdor_core_v1_PluginWindowPlatformInfo__Output } from '../../../verdor/core/v1/PluginWindowPlatformInfo';

export interface PluginWindowBlueprintInfo {
  'windowKey'?: (string);
  'preset'?: (string);
  'title'?: (string);
  'icon'?: (string);
  'autoOpenOnEnable'?: (boolean);
  'allowPopOutFromTab'?: (boolean);
  'uiMode'?: (string);
  'entry'?: (string);
  'viewId'?: (string);
  'staticViewPath'?: (string);
  'chromeMode'?: (string);
  'defaultWidth'?: (number);
  'defaultHeight'?: (number);
  'minWidth'?: (number);
  'minHeight'?: (number);
  'maxWidth'?: (number);
  'maxHeight'?: (number);
  'resizable'?: (boolean);
  'alwaysOnTop'?: (boolean);
  'transparent'?: (boolean);
  'clickThrough'?: (string);
  'snapToEdge'?: (boolean);
  'showOnAllWorkspaces'?: (boolean);
  'popover'?: (_verdor_core_v1_PluginWindowPopoverInfo | null);
  'mobile'?: (_verdor_core_v1_PluginWindowPlatformInfo | null);
  'web'?: (_verdor_core_v1_PluginWindowPlatformInfo | null);
  'tui'?: (_verdor_core_v1_PluginWindowPlatformInfo | null);
}

export interface PluginWindowBlueprintInfo__Output {
  'windowKey': (string);
  'preset': (string);
  'title': (string);
  'icon': (string);
  'autoOpenOnEnable': (boolean);
  'allowPopOutFromTab': (boolean);
  'uiMode': (string);
  'entry': (string);
  'viewId': (string);
  'staticViewPath': (string);
  'chromeMode': (string);
  'defaultWidth': (number);
  'defaultHeight': (number);
  'minWidth': (number);
  'minHeight': (number);
  'maxWidth': (number);
  'maxHeight': (number);
  'resizable': (boolean);
  'alwaysOnTop': (boolean);
  'transparent': (boolean);
  'clickThrough': (string);
  'snapToEdge': (boolean);
  'showOnAllWorkspaces': (boolean);
  'popover': (_verdor_core_v1_PluginWindowPopoverInfo__Output | null);
  'mobile': (_verdor_core_v1_PluginWindowPlatformInfo__Output | null);
  'web': (_verdor_core_v1_PluginWindowPlatformInfo__Output | null);
  'tui': (_verdor_core_v1_PluginWindowPlatformInfo__Output | null);
}
