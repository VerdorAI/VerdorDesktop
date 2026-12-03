// Original file: proto/verdor/core/v1/config.proto

import type { Long } from '@grpc/proto-loader';

export interface TestProviderConnectionResponse {
  'ok'?: (boolean);
  'latencyMs'?: (number | string | Long);
  'message'?: (string);
}

export interface TestProviderConnectionResponse__Output {
  'ok': (boolean);
  'latencyMs': (string);
  'message': (string);
}
