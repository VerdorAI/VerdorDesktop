// Original file: proto/verdor/core/v1/config.proto

import type { ModelCatalogCandidate as _verdor_core_v1_ModelCatalogCandidate, ModelCatalogCandidate__Output as _verdor_core_v1_ModelCatalogCandidate__Output } from '../../../verdor/core/v1/ModelCatalogCandidate';
import type { Long } from '@grpc/proto-loader';

export interface UnregisteredModelEntry {
  'modelId'?: (string);
  'scopeProviderId'?: (string);
  'accountId'?: (string);
  'sourceLabels'?: (string)[];
  'recommended'?: (_verdor_core_v1_ModelCatalogCandidate)[];
  'lastSeenUnixMs'?: (number | string | Long);
}

export interface UnregisteredModelEntry__Output {
  'modelId': (string);
  'scopeProviderId': (string);
  'accountId': (string);
  'sourceLabels': (string)[];
  'recommended': (_verdor_core_v1_ModelCatalogCandidate__Output)[];
  'lastSeenUnixMs': (string);
}
