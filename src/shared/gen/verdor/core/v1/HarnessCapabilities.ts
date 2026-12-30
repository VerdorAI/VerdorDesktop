// Original file: proto/verdor/core/v1/common.proto

import type { SteerCapability as _verdor_core_v1_SteerCapability, SteerCapability__Output as _verdor_core_v1_SteerCapability__Output } from '../../../verdor/core/v1/SteerCapability';
import type { PromptImageCapability as _verdor_core_v1_PromptImageCapability, PromptImageCapability__Output as _verdor_core_v1_PromptImageCapability__Output } from '../../../verdor/core/v1/PromptImageCapability';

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
  'promptImageCapability'?: (_verdor_core_v1_PromptImageCapability);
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
  'promptImageCapability': (_verdor_core_v1_PromptImageCapability__Output);
}
