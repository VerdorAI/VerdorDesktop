// Original file: proto/verdor/core/v1/callback.proto

import type { NativeToolPhase as _verdor_core_v1_NativeToolPhase, NativeToolPhase__Output as _verdor_core_v1_NativeToolPhase__Output } from '../../../verdor/core/v1/NativeToolPhase';
import type { PluginToolBadge as _verdor_core_v1_PluginToolBadge, PluginToolBadge__Output as _verdor_core_v1_PluginToolBadge__Output } from '../../../verdor/core/v1/PluginToolBadge';
import type { PluginToolProgressStep as _verdor_core_v1_PluginToolProgressStep, PluginToolProgressStep__Output as _verdor_core_v1_PluginToolProgressStep__Output } from '../../../verdor/core/v1/PluginToolProgressStep';
import type { Long } from '@grpc/proto-loader';

export interface PluginToolProgressCallback {
  'executionId'?: (string);
  'toolCallId'?: (string);
  'pluginId'?: (string);
  'pluginDisplayName'?: (string);
  'toolName'?: (string);
  'seq'?: (number | string | Long);
  'phase'?: (_verdor_core_v1_NativeToolPhase);
  'headline'?: (string);
  'detailText'?: (string);
  'icon'?: (string);
  'tone'?: (string);
  'percent'?: (number);
  'currentStep'?: (number);
  'totalSteps'?: (number);
  'badges'?: (_verdor_core_v1_PluginToolBadge)[];
  'steps'?: (_verdor_core_v1_PluginToolProgressStep)[];
  'ttlMs'?: (number);
  'spinning'?: (boolean);
  '_percent'?: "percent";
  '_spinning'?: "spinning";
}

export interface PluginToolProgressCallback__Output {
  'executionId': (string);
  'toolCallId': (string);
  'pluginId': (string);
  'pluginDisplayName': (string);
  'toolName': (string);
  'seq': (string);
  'phase': (_verdor_core_v1_NativeToolPhase__Output);
  'headline': (string);
  'detailText': (string);
  'icon': (string);
  'tone': (string);
  'percent'?: (number);
  'currentStep': (number);
  'totalSteps': (number);
  'badges': (_verdor_core_v1_PluginToolBadge__Output)[];
  'steps': (_verdor_core_v1_PluginToolProgressStep__Output)[];
  'ttlMs': (number);
  'spinning'?: (boolean);
  '_percent'?: "percent";
  '_spinning'?: "spinning";
}
