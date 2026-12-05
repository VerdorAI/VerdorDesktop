// Original file: proto/verdor/core/v1/config.proto

import type { Long } from '@grpc/proto-loader';

export interface SetProviderAuthResponse {
  'providerId'?: (string);
  'authConfigured'?: (boolean);
  'authType'?: (string);
  'authExpiresUnixMs'?: (number | string | Long);
  'authHint'?: (string);
}

export interface SetProviderAuthResponse__Output {
  'providerId': (string);
  'authConfigured': (boolean);
  'authType': (string);
  'authExpiresUnixMs': (string);
  'authHint': (string);
}
