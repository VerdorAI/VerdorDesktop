// Original file: proto/verdor/core/v1/plugin.proto

import type { PluginActivationContext as _verdor_core_v1_PluginActivationContext, PluginActivationContext__Output as _verdor_core_v1_PluginActivationContext__Output } from '../../../verdor/core/v1/PluginActivationContext';

export interface EvaluatePluginActivationsRequest {
  'context'?: (_verdor_core_v1_PluginActivationContext | null);
  'pluginIds'?: (string)[];
  'locale'?: (string);
}

export interface EvaluatePluginActivationsRequest__Output {
  'context': (_verdor_core_v1_PluginActivationContext__Output | null);
  'pluginIds': (string)[];
  'locale': (string);
}
