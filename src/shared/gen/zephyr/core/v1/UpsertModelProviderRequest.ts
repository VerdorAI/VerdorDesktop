// Original file: proto/zephyr/core/v1/config.proto

import type { ModelDefinition as _zephyr_core_v1_ModelDefinition, ModelDefinition__Output as _zephyr_core_v1_ModelDefinition__Output } from '../../../zephyr/core/v1/ModelDefinition';

export interface UpsertModelProviderRequest {
  'providerId'?: (string);
  'baseUrl'?: (string);
  'api'?: (string);
  'headers'?: ({[key: string]: string});
  'models'?: (_zephyr_core_v1_ModelDefinition)[];
}

export interface UpsertModelProviderRequest__Output {
  'providerId': (string);
  'baseUrl': (string);
  'api': (string);
  'headers': ({[key: string]: string});
  'models': (_zephyr_core_v1_ModelDefinition__Output)[];
}
