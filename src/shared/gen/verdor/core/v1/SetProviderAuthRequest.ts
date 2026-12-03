// Original file: proto/verdor/core/v1/config.proto

import type { ApiKeyAuthInput as _verdor_core_v1_ApiKeyAuthInput, ApiKeyAuthInput__Output as _verdor_core_v1_ApiKeyAuthInput__Output } from '../../../verdor/core/v1/ApiKeyAuthInput';
import type { OAuthAuthInput as _verdor_core_v1_OAuthAuthInput, OAuthAuthInput__Output as _verdor_core_v1_OAuthAuthInput__Output } from '../../../verdor/core/v1/OAuthAuthInput';

export interface SetProviderAuthRequest {
  'providerId'?: (string);
  'apiKey'?: (_verdor_core_v1_ApiKeyAuthInput | null);
  'oauth'?: (_verdor_core_v1_OAuthAuthInput | null);
  'auth'?: "apiKey"|"oauth";
}

export interface SetProviderAuthRequest__Output {
  'providerId': (string);
  'apiKey'?: (_verdor_core_v1_ApiKeyAuthInput__Output | null);
  'oauth'?: (_verdor_core_v1_OAuthAuthInput__Output | null);
  'auth'?: "apiKey"|"oauth";
}
