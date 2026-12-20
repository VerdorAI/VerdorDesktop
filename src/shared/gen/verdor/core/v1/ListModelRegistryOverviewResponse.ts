// Original file: proto/verdor/core/v1/config.proto

import type { UnregisteredModelEntry as _verdor_core_v1_UnregisteredModelEntry, UnregisteredModelEntry__Output as _verdor_core_v1_UnregisteredModelEntry__Output } from '../../../verdor/core/v1/UnregisteredModelEntry';
import type { ModelCatalogBinding as _verdor_core_v1_ModelCatalogBinding, ModelCatalogBinding__Output as _verdor_core_v1_ModelCatalogBinding__Output } from '../../../verdor/core/v1/ModelCatalogBinding';
import type { Long } from '@grpc/proto-loader';

export interface ListModelRegistryOverviewResponse {
  'unregistered'?: (_verdor_core_v1_UnregisteredModelEntry)[];
  'registered'?: (_verdor_core_v1_ModelCatalogBinding)[];
  'totalCatalogModels'?: (number);
  'catalogUpdatedUnixMs'?: (number | string | Long);
  'catalogReady'?: (boolean);
}

export interface ListModelRegistryOverviewResponse__Output {
  'unregistered': (_verdor_core_v1_UnregisteredModelEntry__Output)[];
  'registered': (_verdor_core_v1_ModelCatalogBinding__Output)[];
  'totalCatalogModels': (number);
  'catalogUpdatedUnixMs': (string);
  'catalogReady': (boolean);
}
