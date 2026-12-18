// Original file: proto/verdor/core/v1/node.proto

import type { HarnessKind as _verdor_core_v1_HarnessKind, HarnessKind__Output as _verdor_core_v1_HarnessKind__Output } from '../../../verdor/core/v1/HarnessKind';
import type { SessionConfigOption as _verdor_core_v1_SessionConfigOption, SessionConfigOption__Output as _verdor_core_v1_SessionConfigOption__Output } from '../../../verdor/core/v1/SessionConfigOption';
import type { HarnessAuthMethod as _verdor_core_v1_HarnessAuthMethod, HarnessAuthMethod__Output as _verdor_core_v1_HarnessAuthMethod__Output } from '../../../verdor/core/v1/HarnessAuthMethod';

export interface WarmupHarnessResponse {
  'harnessKind'?: (_verdor_core_v1_HarnessKind);
  'ready'?: (boolean);
  'authRequired'?: (boolean);
  'errorMessage'?: (string);
  'configOptions'?: (_verdor_core_v1_SessionConfigOption)[];
  'fromCache'?: (boolean);
  'providerId'?: (string);
  'authMethods'?: (_verdor_core_v1_HarnessAuthMethod)[];
  'accountId'?: (string);
}

export interface WarmupHarnessResponse__Output {
  'harnessKind': (_verdor_core_v1_HarnessKind__Output);
  'ready': (boolean);
  'authRequired': (boolean);
  'errorMessage': (string);
  'configOptions': (_verdor_core_v1_SessionConfigOption__Output)[];
  'fromCache': (boolean);
  'providerId': (string);
  'authMethods': (_verdor_core_v1_HarnessAuthMethod__Output)[];
  'accountId': (string);
}
