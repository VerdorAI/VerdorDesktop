// Original file: proto/verdor/core/v1/usage.proto

import type { ProviderQuotaSnapshot as _verdor_core_v1_ProviderQuotaSnapshot, ProviderQuotaSnapshot__Output as _verdor_core_v1_ProviderQuotaSnapshot__Output } from '../../../verdor/core/v1/ProviderQuotaSnapshot';
import type { ModelUsageRow as _verdor_core_v1_ModelUsageRow, ModelUsageRow__Output as _verdor_core_v1_ModelUsageRow__Output } from '../../../verdor/core/v1/ModelUsageRow';
import type { TopUsageSessionRow as _verdor_core_v1_TopUsageSessionRow, TopUsageSessionRow__Output as _verdor_core_v1_TopUsageSessionRow__Output } from '../../../verdor/core/v1/TopUsageSessionRow';
import type { UsageDailyBucket as _verdor_core_v1_UsageDailyBucket, UsageDailyBucket__Output as _verdor_core_v1_UsageDailyBucket__Output } from '../../../verdor/core/v1/UsageDailyBucket';

export interface GetProviderUsageDetailResponse {
  'snapshot'?: (_verdor_core_v1_ProviderQuotaSnapshot | null);
  'models'?: (_verdor_core_v1_ModelUsageRow)[];
  'topSessions'?: (_verdor_core_v1_TopUsageSessionRow)[];
  'dailyBuckets'?: (_verdor_core_v1_UsageDailyBucket)[];
}

export interface GetProviderUsageDetailResponse__Output {
  'snapshot': (_verdor_core_v1_ProviderQuotaSnapshot__Output | null);
  'models': (_verdor_core_v1_ModelUsageRow__Output)[];
  'topSessions': (_verdor_core_v1_TopUsageSessionRow__Output)[];
  'dailyBuckets': (_verdor_core_v1_UsageDailyBucket__Output)[];
}
