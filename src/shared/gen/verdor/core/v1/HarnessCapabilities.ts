// Original file: proto/verdor/core/v1/common.proto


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
}
