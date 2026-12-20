// Original file: proto/verdor/core/v1/config.proto

import type { Long } from '@grpc/proto-loader';

export interface ModelCatalogCandidate {
  'catalogRef'?: (string);
  'providerId'?: (string);
  'modelId'?: (string);
  'displayName'?: (string);
  'contextWindow'?: (number | string | Long);
  'maxTokens'?: (number | string | Long);
  'reasoning'?: (boolean);
  'attachment'?: (boolean);
  'input'?: (string)[];
  'canonicalId'?: (string);
  'matchReason'?: (string);
}

export interface ModelCatalogCandidate__Output {
  'catalogRef': (string);
  'providerId': (string);
  'modelId': (string);
  'displayName': (string);
  'contextWindow': (string);
  'maxTokens': (string);
  'reasoning': (boolean);
  'attachment': (boolean);
  'input': (string)[];
  'canonicalId': (string);
  'matchReason': (string);
}
