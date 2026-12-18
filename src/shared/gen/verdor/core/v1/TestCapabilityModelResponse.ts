// Original file: proto/verdor/core/v1/config.proto

import type { Long } from '@grpc/proto-loader';

export interface TestCapabilityModelResponse {
  'ok'?: (boolean);
  'latencyMs'?: (number | string | Long);
  'providerId'?: (string);
  'modelId'?: (string);
  'errorCode'?: (string);
  'message'?: (string);
  'detail'?: (string);
}

export interface TestCapabilityModelResponse__Output {
  'ok': (boolean);
  'latencyMs': (string);
  'providerId': (string);
  'modelId': (string);
  'errorCode': (string);
  'message': (string);
  'detail': (string);
}
