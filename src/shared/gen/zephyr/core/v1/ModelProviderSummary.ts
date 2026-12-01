// Original file: proto/zephyr/core/v1/config.proto

import type { ModelDefinition as _zephyr_core_v1_ModelDefinition, ModelDefinition__Output as _zephyr_core_v1_ModelDefinition__Output } from '../../../zephyr/core/v1/ModelDefinition';
import type { Long } from '@grpc/proto-loader';

export interface ModelProviderSummary {
  'providerId'?: (string);
  'baseUrl'?: (string);
  'api'?: (string);
  'authConfigured'?: (boolean);
  'authType'?: (string);
  'authExpiresUnixMs'?: (number | string | Long);
  'models'?: (_zephyr_core_v1_ModelDefinition)[];
}

export interface ModelProviderSummary__Output {
  'providerId': (string);
  'baseUrl': (string);
  'api': (string);
  'authConfigured': (boolean);
  'authType': (string);
  'authExpiresUnixMs': (string);
  'models': (_zephyr_core_v1_ModelDefinition__Output)[];
}
