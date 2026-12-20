// Original file: proto/verdor/core/v1/config.proto

import type { ModelDefinition as _verdor_core_v1_ModelDefinition, ModelDefinition__Output as _verdor_core_v1_ModelDefinition__Output } from '../../../verdor/core/v1/ModelDefinition';
import type { Long } from '@grpc/proto-loader';

export interface ModelCatalogBinding {
  'bindingId'?: (string);
  'scopeProviderId'?: (string);
  'accountId'?: (string);
  'modelId'?: (string);
  'displayName'?: (string);
  'catalogRef'?: (string);
  'contextWindow'?: (number | string | Long);
  'cachedContextWindow'?: (number | string | Long);
  'cachedMaxTokens'?: (number | string | Long);
  'cachedDisplayName'?: (string);
  'updatedUnixMs'?: (number | string | Long);
  'resolvedPreview'?: (_verdor_core_v1_ModelDefinition | null);
}

export interface ModelCatalogBinding__Output {
  'bindingId': (string);
  'scopeProviderId': (string);
  'accountId': (string);
  'modelId': (string);
  'displayName': (string);
  'catalogRef': (string);
  'contextWindow': (string);
  'cachedContextWindow': (string);
  'cachedMaxTokens': (string);
  'cachedDisplayName': (string);
  'updatedUnixMs': (string);
  'resolvedPreview': (_verdor_core_v1_ModelDefinition__Output | null);
}
