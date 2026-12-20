// Original file: proto/verdor/core/v1/config.proto

import type { ModelDefinition as _verdor_core_v1_ModelDefinition, ModelDefinition__Output as _verdor_core_v1_ModelDefinition__Output } from '../../../verdor/core/v1/ModelDefinition';
import type { ModelCatalogCandidate as _verdor_core_v1_ModelCatalogCandidate, ModelCatalogCandidate__Output as _verdor_core_v1_ModelCatalogCandidate__Output } from '../../../verdor/core/v1/ModelCatalogCandidate';

export interface ResolvedModelMetadata {
  'queryProviderId'?: (string);
  'queryModelId'?: (string);
  'matched'?: (boolean);
  'matchedProvider'?: (string);
  'model'?: (_verdor_core_v1_ModelDefinition | null);
  'matchSource'?: (string);
  'catalogRef'?: (string);
  'candidates'?: (_verdor_core_v1_ModelCatalogCandidate)[];
}

export interface ResolvedModelMetadata__Output {
  'queryProviderId': (string);
  'queryModelId': (string);
  'matched': (boolean);
  'matchedProvider': (string);
  'model': (_verdor_core_v1_ModelDefinition__Output | null);
  'matchSource': (string);
  'catalogRef': (string);
  'candidates': (_verdor_core_v1_ModelCatalogCandidate__Output)[];
}
