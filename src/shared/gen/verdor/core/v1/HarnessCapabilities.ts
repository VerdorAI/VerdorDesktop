// Original file: proto/verdor/core/v1/common.proto

import type { SteerCapability as _verdor_core_v1_SteerCapability, SteerCapability__Output as _verdor_core_v1_SteerCapability__Output } from '../../../verdor/core/v1/SteerCapability';

export interface HarnessCapabilities {
  'supportsSteer'?: (boolean);
  'supportsFollowUp'?: (boolean);
  'supportsApprovalRewrite'?: (boolean);
  'supportsCheckpointUndo'?: (boolean);
  'usesCoreModelCatalog'?: (boolean);
  'supportsSessionResume'?: (boolean);
  'supportsStreaming'?: (boolean);
  'supportsToolApproval'?: (boolean);
  'supportsSkillIsolation'?: (boolean);
  'supportsMcpOverride'?: (boolean);
  'supportsSessionFork'?: (boolean);
  'supportsQueueControl'?: (boolean);
  'supportsStructuredUiPrompt'?: (boolean);
  'supportsConversationRollback'?: (boolean);
  'daemonFollowUp'?: (boolean);
  'supportsCrossProviderContinuation'?: (boolean);
  'supportsNativeModelSwitch'?: (boolean);
  'steerCapability'?: (_verdor_core_v1_SteerCapability);
}

export interface HarnessCapabilities__Output {
  'supportsSteer': (boolean);
  'supportsFollowUp': (boolean);
  'supportsApprovalRewrite': (boolean);
  'supportsCheckpointUndo': (boolean);
  'usesCoreModelCatalog': (boolean);
  'supportsSessionResume': (boolean);
  'supportsStreaming': (boolean);
  'supportsToolApproval': (boolean);
  'supportsSkillIsolation': (boolean);
  'supportsMcpOverride': (boolean);
  'supportsSessionFork': (boolean);
  'supportsQueueControl': (boolean);
  'supportsStructuredUiPrompt': (boolean);
  'supportsConversationRollback': (boolean);
  'daemonFollowUp': (boolean);
  'supportsCrossProviderContinuation': (boolean);
  'supportsNativeModelSwitch': (boolean);
  'steerCapability': (_verdor_core_v1_SteerCapability__Output);
}
