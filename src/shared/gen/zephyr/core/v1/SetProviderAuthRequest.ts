// Original file: proto/zephyr/core/v1/config.proto

import type { ApiKeyAuthInput as _zephyr_core_v1_ApiKeyAuthInput, ApiKeyAuthInput__Output as _zephyr_core_v1_ApiKeyAuthInput__Output } from '../../../zephyr/core/v1/ApiKeyAuthInput';
import type { OAuthAuthInput as _zephyr_core_v1_OAuthAuthInput, OAuthAuthInput__Output as _zephyr_core_v1_OAuthAuthInput__Output } from '../../../zephyr/core/v1/OAuthAuthInput';

export interface SetProviderAuthRequest {
  'providerId'?: (string);
  'apiKey'?: (_zephyr_core_v1_ApiKeyAuthInput | null);
  'oauth'?: (_zephyr_core_v1_OAuthAuthInput | null);
  'auth'?: "apiKey"|"oauth";
}

export interface SetProviderAuthRequest__Output {
  'providerId': (string);
  'apiKey'?: (_zephyr_core_v1_ApiKeyAuthInput__Output | null);
  'oauth'?: (_zephyr_core_v1_OAuthAuthInput__Output | null);
  'auth'?: "apiKey"|"oauth";
}
