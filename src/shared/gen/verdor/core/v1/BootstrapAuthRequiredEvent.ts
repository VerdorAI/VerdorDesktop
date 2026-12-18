// Original file: proto/verdor/core/v1/session.proto

import type { HarnessAuthMethod as _verdor_core_v1_HarnessAuthMethod, HarnessAuthMethod__Output as _verdor_core_v1_HarnessAuthMethod__Output } from '../../../verdor/core/v1/HarnessAuthMethod';

export interface BootstrapAuthRequiredEvent {
  'providerId'?: (string);
  'providerName'?: (string);
  'reason'?: (string);
  'authUrl'?: (string);
  'failedPhase'?: (string);
  'authMethods'?: (_verdor_core_v1_HarnessAuthMethod)[];
  'accountId'?: (string);
  'accountLabel'?: (string);
}

export interface BootstrapAuthRequiredEvent__Output {
  'providerId': (string);
  'providerName': (string);
  'reason': (string);
  'authUrl': (string);
  'failedPhase': (string);
  'authMethods': (_verdor_core_v1_HarnessAuthMethod__Output)[];
  'accountId': (string);
  'accountLabel': (string);
}
