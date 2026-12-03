// Original file: proto/verdor/core/v1/config.proto

import type { ModelCostConfig as _verdor_core_v1_ModelCostConfig, ModelCostConfig__Output as _verdor_core_v1_ModelCostConfig__Output } from '../../../verdor/core/v1/ModelCostConfig';
import type { Long } from '@grpc/proto-loader';

export interface ModelDefinition {
  'id'?: (string);
  'name'?: (string);
  'reasoning'?: (boolean);
  'input'?: (string)[];
  'contextWindow'?: (number | string | Long);
  'maxTokens'?: (number | string | Long);
  'cost'?: (_verdor_core_v1_ModelCostConfig | null);
  'api'?: (string);
  'baseUrl'?: (string);
}

export interface ModelDefinition__Output {
  'id': (string);
  'name': (string);
  'reasoning': (boolean);
  'input': (string)[];
  'contextWindow': (string);
  'maxTokens': (string);
  'cost': (_verdor_core_v1_ModelCostConfig__Output | null);
  'api': (string);
  'baseUrl': (string);
}
