// Original file: proto/verdor/core/v1/usage.proto

import type { ProviderQuotaSnapshot as _verdor_core_v1_ProviderQuotaSnapshot, ProviderQuotaSnapshot__Output as _verdor_core_v1_ProviderQuotaSnapshot__Output } from '../../../verdor/core/v1/ProviderQuotaSnapshot';
import type { UsageLocalSummary as _verdor_core_v1_UsageLocalSummary, UsageLocalSummary__Output as _verdor_core_v1_UsageLocalSummary__Output } from '../../../verdor/core/v1/UsageLocalSummary';
import type { UsageDailyBucket as _verdor_core_v1_UsageDailyBucket, UsageDailyBucket__Output as _verdor_core_v1_UsageDailyBucket__Output } from '../../../verdor/core/v1/UsageDailyBucket';
import type { ModelUsageRow as _verdor_core_v1_ModelUsageRow, ModelUsageRow__Output as _verdor_core_v1_ModelUsageRow__Output } from '../../../verdor/core/v1/ModelUsageRow';
import type { ProjectUsageRow as _verdor_core_v1_ProjectUsageRow, ProjectUsageRow__Output as _verdor_core_v1_ProjectUsageRow__Output } from '../../../verdor/core/v1/ProjectUsageRow';
import type { Long } from '@grpc/proto-loader';

export interface GetUsageOverviewResponse {
  'providers'?: (_verdor_core_v1_ProviderQuotaSnapshot)[];
  'unsignedProviderCount'?: (number);
  'localSummary'?: (_verdor_core_v1_UsageLocalSummary | null);
  'dailyBuckets'?: (_verdor_core_v1_UsageDailyBucket)[];
  'topModels'?: (_verdor_core_v1_ModelUsageRow)[];
  'topProjects'?: (_verdor_core_v1_ProjectUsageRow)[];
  'generatedAtUnixMs'?: (number | string | Long);
}

export interface GetUsageOverviewResponse__Output {
  'providers': (_verdor_core_v1_ProviderQuotaSnapshot__Output)[];
  'unsignedProviderCount': (number);
  'localSummary': (_verdor_core_v1_UsageLocalSummary__Output | null);
  'dailyBuckets': (_verdor_core_v1_UsageDailyBucket__Output)[];
  'topModels': (_verdor_core_v1_ModelUsageRow__Output)[];
  'topProjects': (_verdor_core_v1_ProjectUsageRow__Output)[];
  'generatedAtUnixMs': (string);
}
