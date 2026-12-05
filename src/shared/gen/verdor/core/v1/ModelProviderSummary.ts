// Original file: proto/verdor/core/v1/config.proto

import type { ModelDefinition as _verdor_core_v1_ModelDefinition, ModelDefinition__Output as _verdor_core_v1_ModelDefinition__Output } from '../../../verdor/core/v1/ModelDefinition';
import type { Long } from '@grpc/proto-loader';

export interface ModelProviderSummary {
  'providerId'?: (string);
  'baseUrl'?: (string);
  'api'?: (string);
  'authConfigured'?: (boolean);
  'authType'?: (string);
  'authExpiresUnixMs'?: (number | string | Long);
  'models'?: (_verdor_core_v1_ModelDefinition)[];
  'displayName'?: (string);
  'presetId'?: (string);
  'authOptional'?: (boolean);
  'authHint'?: (string);
  'customHeaderKeys'?: (string)[];
}

export interface ModelProviderSummary__Output {
  'providerId': (string);
  'baseUrl': (string);
  'api': (string);
  'authConfigured': (boolean);
  'authType': (string);
  'authExpiresUnixMs': (string);
  'models': (_verdor_core_v1_ModelDefinition__Output)[];
  'displayName': (string);
  'presetId': (string);
  'authOptional': (boolean);
  'authHint': (string);
  'customHeaderKeys': (string)[];
}
