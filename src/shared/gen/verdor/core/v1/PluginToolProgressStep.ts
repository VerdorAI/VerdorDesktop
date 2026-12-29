// Original file: proto/verdor/core/v1/callback.proto

import type { PluginToolStepStatus as _verdor_core_v1_PluginToolStepStatus, PluginToolStepStatus__Output as _verdor_core_v1_PluginToolStepStatus__Output } from '../../../verdor/core/v1/PluginToolStepStatus';

export interface PluginToolProgressStep {
  'id'?: (string);
  'label'?: (string);
  'status'?: (_verdor_core_v1_PluginToolStepStatus);
  'detail'?: (string);
}

export interface PluginToolProgressStep__Output {
  'id': (string);
  'label': (string);
  'status': (_verdor_core_v1_PluginToolStepStatus__Output);
  'detail': (string);
}
