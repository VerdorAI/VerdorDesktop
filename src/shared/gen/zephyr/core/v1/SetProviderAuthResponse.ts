// Original file: proto/zephyr/core/v1/config.proto

import type { Long } from '@grpc/proto-loader';

export interface SetProviderAuthResponse {
  'providerId'?: (string);
  'authConfigured'?: (boolean);
  'authType'?: (string);
  'authExpiresUnixMs'?: (number | string | Long);
}

export interface SetProviderAuthResponse__Output {
  'providerId': (string);
  'authConfigured': (boolean);
  'authType': (string);
  'authExpiresUnixMs': (string);
}
