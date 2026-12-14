// Original file: proto/verdor/core/v1/config.proto

import type { ModelDefinition as _verdor_core_v1_ModelDefinition, ModelDefinition__Output as _verdor_core_v1_ModelDefinition__Output } from '../../../verdor/core/v1/ModelDefinition';
import type { ApiKeyAuthInput as _verdor_core_v1_ApiKeyAuthInput, ApiKeyAuthInput__Output as _verdor_core_v1_ApiKeyAuthInput__Output } from '../../../verdor/core/v1/ApiKeyAuthInput';

export interface UpsertModelProviderRequest {
  'providerId'?: (string);
  'baseUrl'?: (string);
  'api'?: (string);
  'headers'?: ({[key: string]: string});
  'models'?: (_verdor_core_v1_ModelDefinition)[];
  'displayName'?: (string);
  'presetId'?: (string);
  'authOptional'?: (boolean);
  'inlineApiKey'?: (_verdor_core_v1_ApiKeyAuthInput | null);
}

export interface UpsertModelProviderRequest__Output {
  'providerId': (string);
  'baseUrl': (string);
  'api': (string);
  'headers': ({[key: string]: string});
  'models': (_verdor_core_v1_ModelDefinition__Output)[];
  'displayName': (string);
  'presetId': (string);
  'authOptional': (boolean);
  'inlineApiKey': (_verdor_core_v1_ApiKeyAuthInput__Output | null);
}
