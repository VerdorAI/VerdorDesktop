// Original file: proto/verdor/core/v1/config.proto

import type { Long } from '@grpc/proto-loader';

export interface HarnessThirdPartyModelEntry {
  'modelId'?: (string);
  'displayName'?: (string);
  'providerId'?: (string);
  'profileName'?: (string);
  'isDefault'?: (boolean);
  'reasoningEffort'?: (string);
  'description'?: (string);
  'contextWindow'?: (number | string | Long);
  'catalogRef'?: (string);
  'matchSource'?: (string);
  'effectiveContextWindow'?: (number | string | Long);
  'cachedDisplayName'?: (string);
}

export interface HarnessThirdPartyModelEntry__Output {
  'modelId': (string);
  'displayName': (string);
  'providerId': (string);
  'profileName': (string);
  'isDefault': (boolean);
  'reasoningEffort': (string);
  'description': (string);
  'contextWindow': (string);
  'catalogRef': (string);
  'matchSource': (string);
  'effectiveContextWindow': (string);
  'cachedDisplayName': (string);
}
