// Original file: proto/verdor/core/v1/usage.proto

import type { UsageTimeRange as _verdor_core_v1_UsageTimeRange, UsageTimeRange__Output as _verdor_core_v1_UsageTimeRange__Output } from '../../../verdor/core/v1/UsageTimeRange';

export interface GetUsageOverviewRequest {
  'range'?: (_verdor_core_v1_UsageTimeRange);
  'tzOffsetMinutes'?: (number);
  'includeUnsignedProviders'?: (boolean);
}

export interface GetUsageOverviewRequest__Output {
  'range': (_verdor_core_v1_UsageTimeRange__Output);
  'tzOffsetMinutes': (number);
  'includeUnsignedProviders': (boolean);
}
