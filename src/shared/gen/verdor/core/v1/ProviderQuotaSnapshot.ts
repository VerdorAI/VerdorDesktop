// Original file: proto/verdor/core/v1/usage.proto

import type { HarnessKind as _verdor_core_v1_HarnessKind, HarnessKind__Output as _verdor_core_v1_HarnessKind__Output } from '../../../verdor/core/v1/HarnessKind';
import type { HarnessAuthState as _verdor_core_v1_HarnessAuthState, HarnessAuthState__Output as _verdor_core_v1_HarnessAuthState__Output } from '../../../verdor/core/v1/HarnessAuthState';
import type { QuotaSupportKind as _verdor_core_v1_QuotaSupportKind, QuotaSupportKind__Output as _verdor_core_v1_QuotaSupportKind__Output } from '../../../verdor/core/v1/QuotaSupportKind';
import type { QuotaFetchStatus as _verdor_core_v1_QuotaFetchStatus, QuotaFetchStatus__Output as _verdor_core_v1_QuotaFetchStatus__Output } from '../../../verdor/core/v1/QuotaFetchStatus';
import type { QuotaWindow as _verdor_core_v1_QuotaWindow, QuotaWindow__Output as _verdor_core_v1_QuotaWindow__Output } from '../../../verdor/core/v1/QuotaWindow';
import type { ExtraUsageInfo as _verdor_core_v1_ExtraUsageInfo, ExtraUsageInfo__Output as _verdor_core_v1_ExtraUsageInfo__Output } from '../../../verdor/core/v1/ExtraUsageInfo';
import type { UsageMetrics as _verdor_core_v1_UsageMetrics, UsageMetrics__Output as _verdor_core_v1_UsageMetrics__Output } from '../../../verdor/core/v1/UsageMetrics';
import type { Long } from '@grpc/proto-loader';

export interface ProviderQuotaSnapshot {
  'providerId'?: (string);
  'harnessKind'?: (_verdor_core_v1_HarnessKind);
  'displayName'?: (string);
  'iconKey'?: (string);
  'authState'?: (_verdor_core_v1_HarnessAuthState);
  'supportKind'?: (_verdor_core_v1_QuotaSupportKind);
  'fetchStatus'?: (_verdor_core_v1_QuotaFetchStatus);
  'planLabel'?: (string);
  'maskedAccount'?: (string);
  'windows'?: (_verdor_core_v1_QuotaWindow)[];
  'extraUsage'?: (_verdor_core_v1_ExtraUsageInfo | null);
  'dataSource'?: (string);
  'fetchedAtUnixMs'?: (number | string | Long);
  'cooldownUntilUnixMs'?: (number | string | Long);
  'statusMessage'?: (string);
  'diagnosticCode'?: (string);
  'rangeLocalUsage'?: (_verdor_core_v1_UsageMetrics | null);
  'rangeTurnCount'?: (number);
  'rangeSessionCount'?: (number);
  'windowsComplete'?: (boolean);
  'accountId'?: (string);
  'accountLabel'?: (string);
  'isDefaultAccount'?: (boolean);
  'accountIdentityHash'?: (string);
  '_windowsComplete'?: "windowsComplete";
}

export interface ProviderQuotaSnapshot__Output {
  'providerId': (string);
  'harnessKind': (_verdor_core_v1_HarnessKind__Output);
  'displayName': (string);
  'iconKey': (string);
  'authState': (_verdor_core_v1_HarnessAuthState__Output);
  'supportKind': (_verdor_core_v1_QuotaSupportKind__Output);
  'fetchStatus': (_verdor_core_v1_QuotaFetchStatus__Output);
  'planLabel': (string);
  'maskedAccount': (string);
  'windows': (_verdor_core_v1_QuotaWindow__Output)[];
  'extraUsage': (_verdor_core_v1_ExtraUsageInfo__Output | null);
  'dataSource': (string);
  'fetchedAtUnixMs': (string);
  'cooldownUntilUnixMs': (string);
  'statusMessage': (string);
  'diagnosticCode': (string);
  'rangeLocalUsage': (_verdor_core_v1_UsageMetrics__Output | null);
  'rangeTurnCount': (number);
  'rangeSessionCount': (number);
  'windowsComplete'?: (boolean);
  'accountId': (string);
  'accountLabel': (string);
  'isDefaultAccount': (boolean);
  'accountIdentityHash': (string);
  '_windowsComplete'?: "windowsComplete";
}
