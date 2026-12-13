// Original file: proto/verdor/core/v1/usage.proto

import type { UsageMetrics as _verdor_core_v1_UsageMetrics, UsageMetrics__Output as _verdor_core_v1_UsageMetrics__Output } from '../../../verdor/core/v1/UsageMetrics';
import type { Long } from '@grpc/proto-loader';

export interface TopUsageSessionRow {
  'sessionId'?: (string);
  'title'?: (string);
  'projectName'?: (string);
  'modelId'?: (string);
  'usage'?: (_verdor_core_v1_UsageMetrics | null);
  'updatedUnixMs'?: (number | string | Long);
}

export interface TopUsageSessionRow__Output {
  'sessionId': (string);
  'title': (string);
  'projectName': (string);
  'modelId': (string);
  'usage': (_verdor_core_v1_UsageMetrics__Output | null);
  'updatedUnixMs': (string);
}
