// Original file: proto/verdor/core/v1/common.proto

import type { HarnessAccountKind as _verdor_core_v1_HarnessAccountKind, HarnessAccountKind__Output as _verdor_core_v1_HarnessAccountKind__Output } from '../../../verdor/core/v1/HarnessAccountKind';
import type { HarnessAuthState as _verdor_core_v1_HarnessAuthState, HarnessAuthState__Output as _verdor_core_v1_HarnessAuthState__Output } from '../../../verdor/core/v1/HarnessAuthState';
import type { HarnessAuthMethod as _verdor_core_v1_HarnessAuthMethod, HarnessAuthMethod__Output as _verdor_core_v1_HarnessAuthMethod__Output } from '../../../verdor/core/v1/HarnessAuthMethod';
import type { Long } from '@grpc/proto-loader';

export interface HarnessAccountSummary {
  'accountId'?: (string);
  'providerId'?: (string);
  'label'?: (string);
  'kind'?: (_verdor_core_v1_HarnessAccountKind);
  'authMode'?: (string);
  'enabled'?: (boolean);
  'isDefault'?: (boolean);
  'authState'?: (_verdor_core_v1_HarnessAuthState);
  'maskedIdentity'?: (string);
  'planLabel'?: (string);
  'authMethods'?: (_verdor_core_v1_HarnessAuthMethod)[];
  'supportsLogout'?: (boolean);
  'envKeys'?: (string)[];
  'authHint'?: (string);
  'createdUnixMs'?: (number | string | Long);
  'lastUsedUnixMs'?: (number | string | Long);
}

export interface HarnessAccountSummary__Output {
  'accountId': (string);
  'providerId': (string);
  'label': (string);
  'kind': (_verdor_core_v1_HarnessAccountKind__Output);
  'authMode': (string);
  'enabled': (boolean);
  'isDefault': (boolean);
  'authState': (_verdor_core_v1_HarnessAuthState__Output);
  'maskedIdentity': (string);
  'planLabel': (string);
  'authMethods': (_verdor_core_v1_HarnessAuthMethod__Output)[];
  'supportsLogout': (boolean);
  'envKeys': (string)[];
  'authHint': (string);
  'createdUnixMs': (string);
  'lastUsedUnixMs': (string);
}
