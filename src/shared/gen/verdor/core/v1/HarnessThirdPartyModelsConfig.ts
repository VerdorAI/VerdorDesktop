// Original file: proto/verdor/core/v1/config.proto

import type { HarnessThirdPartyProviderEntry as _verdor_core_v1_HarnessThirdPartyProviderEntry, HarnessThirdPartyProviderEntry__Output as _verdor_core_v1_HarnessThirdPartyProviderEntry__Output } from '../../../verdor/core/v1/HarnessThirdPartyProviderEntry';
import type { HarnessThirdPartyModelEntry as _verdor_core_v1_HarnessThirdPartyModelEntry, HarnessThirdPartyModelEntry__Output as _verdor_core_v1_HarnessThirdPartyModelEntry__Output } from '../../../verdor/core/v1/HarnessThirdPartyModelEntry';
import type { ClaudeModelSlotOverrides as _verdor_core_v1_ClaudeModelSlotOverrides, ClaudeModelSlotOverrides__Output as _verdor_core_v1_ClaudeModelSlotOverrides__Output } from '../../../verdor/core/v1/ClaudeModelSlotOverrides';

export interface HarnessThirdPartyModelsConfig {
  'providerId'?: (string);
  'accountId'?: (string);
  'supported'?: (boolean);
  'configPath'?: (string);
  'configExists'?: (boolean);
  'activeProviderId'?: (string);
  'defaultModel'?: (string);
  'providers'?: (_verdor_core_v1_HarnessThirdPartyProviderEntry)[];
  'models'?: (_verdor_core_v1_HarnessThirdPartyModelEntry)[];
  'claudeSlots'?: (_verdor_core_v1_ClaudeModelSlotOverrides | null);
  'authTokenEnvKey'?: (string);
  'readOnly'?: (boolean);
  'warning'?: (string);
}

export interface HarnessThirdPartyModelsConfig__Output {
  'providerId': (string);
  'accountId': (string);
  'supported': (boolean);
  'configPath': (string);
  'configExists': (boolean);
  'activeProviderId': (string);
  'defaultModel': (string);
  'providers': (_verdor_core_v1_HarnessThirdPartyProviderEntry__Output)[];
  'models': (_verdor_core_v1_HarnessThirdPartyModelEntry__Output)[];
  'claudeSlots': (_verdor_core_v1_ClaudeModelSlotOverrides__Output | null);
  'authTokenEnvKey': (string);
  'readOnly': (boolean);
  'warning': (string);
}
