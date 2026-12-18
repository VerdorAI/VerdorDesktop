// Original file: proto/verdor/core/v1/config.proto

import type { HarnessAccountSummary as _verdor_core_v1_HarnessAccountSummary, HarnessAccountSummary__Output as _verdor_core_v1_HarnessAccountSummary__Output } from '../../../verdor/core/v1/HarnessAccountSummary';

export interface ListHarnessAccountsResponse {
  'providerId'?: (string);
  'defaultAccountId'?: (string);
  'accounts'?: (_verdor_core_v1_HarnessAccountSummary)[];
}

export interface ListHarnessAccountsResponse__Output {
  'providerId': (string);
  'defaultAccountId': (string);
  'accounts': (_verdor_core_v1_HarnessAccountSummary__Output)[];
}
