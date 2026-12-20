// Original file: proto/verdor/core/v1/config.proto

import type { ModelCatalogCandidate as _verdor_core_v1_ModelCatalogCandidate, ModelCatalogCandidate__Output as _verdor_core_v1_ModelCatalogCandidate__Output } from '../../../verdor/core/v1/ModelCatalogCandidate';
import type { Long } from '@grpc/proto-loader';

export interface SearchModelCatalogResponse {
  'recommended'?: (_verdor_core_v1_ModelCatalogCandidate)[];
  'items'?: (_verdor_core_v1_ModelCatalogCandidate)[];
  'totalCatalogModels'?: (number);
  'catalogUpdatedUnixMs'?: (number | string | Long);
  'catalogReady'?: (boolean);
}

export interface SearchModelCatalogResponse__Output {
  'recommended': (_verdor_core_v1_ModelCatalogCandidate__Output)[];
  'items': (_verdor_core_v1_ModelCatalogCandidate__Output)[];
  'totalCatalogModels': (number);
  'catalogUpdatedUnixMs': (string);
  'catalogReady': (boolean);
}
