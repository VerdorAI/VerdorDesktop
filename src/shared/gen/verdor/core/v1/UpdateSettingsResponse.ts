// Original file: proto/verdor/core/v1/config.proto

import type { GetConfigSummaryResponse as _verdor_core_v1_GetConfigSummaryResponse, GetConfigSummaryResponse__Output as _verdor_core_v1_GetConfigSummaryResponse__Output } from '../../../verdor/core/v1/GetConfigSummaryResponse';
import type { Long } from '@grpc/proto-loader';

export interface UpdateSettingsResponse {
  'summary'?: (_verdor_core_v1_GetConfigSummaryResponse | null);
  'applied'?: (boolean);
  'revision'?: (number | string | Long);
  'summaryWarning'?: (string);
}

export interface UpdateSettingsResponse__Output {
  'summary': (_verdor_core_v1_GetConfigSummaryResponse__Output | null);
  'applied': (boolean);
  'revision': (string);
  'summaryWarning': (string);
}
