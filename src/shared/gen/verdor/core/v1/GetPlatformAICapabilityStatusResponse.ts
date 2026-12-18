// Original file: proto/verdor/core/v1/config.proto

import type { PlatformAIActivityEntry as _verdor_core_v1_PlatformAIActivityEntry, PlatformAIActivityEntry__Output as _verdor_core_v1_PlatformAIActivityEntry__Output } from '../../../verdor/core/v1/PlatformAIActivityEntry';

export interface GetPlatformAICapabilityStatusResponse {
  'enabled'?: (boolean);
  'modelReady'?: (boolean);
  'providerId'?: (string);
  'modelId'?: (string);
  'supportedFeatures'?: (string)[];
  'recentActivities'?: (_verdor_core_v1_PlatformAIActivityEntry)[];
}

export interface GetPlatformAICapabilityStatusResponse__Output {
  'enabled': (boolean);
  'modelReady': (boolean);
  'providerId': (string);
  'modelId': (string);
  'supportedFeatures': (string)[];
  'recentActivities': (_verdor_core_v1_PlatformAIActivityEntry__Output)[];
}
