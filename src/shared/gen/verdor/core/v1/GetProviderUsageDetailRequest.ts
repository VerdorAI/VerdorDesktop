// Original file: proto/verdor/core/v1/usage.proto

import type { UsageTimeRange as _verdor_core_v1_UsageTimeRange, UsageTimeRange__Output as _verdor_core_v1_UsageTimeRange__Output } from '../../../verdor/core/v1/UsageTimeRange';

export interface GetProviderUsageDetailRequest {
  'providerId'?: (string);
  'range'?: (_verdor_core_v1_UsageTimeRange);
  'tzOffsetMinutes'?: (number);
  'accountId'?: (string);
}

export interface GetProviderUsageDetailRequest__Output {
  'providerId': (string);
  'range': (_verdor_core_v1_UsageTimeRange__Output);
  'tzOffsetMinutes': (number);
  'accountId': (string);
}
