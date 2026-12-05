// Original file: proto/verdor/core/v1/config.proto

import type { ModelMetadataQuery as _verdor_core_v1_ModelMetadataQuery, ModelMetadataQuery__Output as _verdor_core_v1_ModelMetadataQuery__Output } from '../../../verdor/core/v1/ModelMetadataQuery';

export interface ResolveModelMetadataRequest {
  'queries'?: (_verdor_core_v1_ModelMetadataQuery)[];
  'refreshCatalog'?: (boolean);
}

export interface ResolveModelMetadataRequest__Output {
  'queries': (_verdor_core_v1_ModelMetadataQuery__Output)[];
  'refreshCatalog': (boolean);
}
