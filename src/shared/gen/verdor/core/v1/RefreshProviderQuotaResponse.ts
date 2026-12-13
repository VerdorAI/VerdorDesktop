// Original file: proto/verdor/core/v1/usage.proto

import type { ProviderQuotaSnapshot as _verdor_core_v1_ProviderQuotaSnapshot, ProviderQuotaSnapshot__Output as _verdor_core_v1_ProviderQuotaSnapshot__Output } from '../../../verdor/core/v1/ProviderQuotaSnapshot';

export interface RefreshProviderQuotaResponse {
  'providers'?: (_verdor_core_v1_ProviderQuotaSnapshot)[];
  'refreshedCount'?: (number);
  'skippedCooldownCount'?: (number);
}

export interface RefreshProviderQuotaResponse__Output {
  'providers': (_verdor_core_v1_ProviderQuotaSnapshot__Output)[];
  'refreshedCount': (number);
  'skippedCooldownCount': (number);
}
