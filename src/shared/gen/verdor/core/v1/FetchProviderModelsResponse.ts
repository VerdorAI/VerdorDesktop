// Original file: proto/verdor/core/v1/config.proto

import type { ModelDefinition as _verdor_core_v1_ModelDefinition, ModelDefinition__Output as _verdor_core_v1_ModelDefinition__Output } from '../../../verdor/core/v1/ModelDefinition';

export interface FetchProviderModelsResponse {
  'ok'?: (boolean);
  'supportsModelListing'?: (boolean);
  'message'?: (string);
  'models'?: (_verdor_core_v1_ModelDefinition)[];
}

export interface FetchProviderModelsResponse__Output {
  'ok': (boolean);
  'supportsModelListing': (boolean);
  'message': (string);
  'models': (_verdor_core_v1_ModelDefinition__Output)[];
}
