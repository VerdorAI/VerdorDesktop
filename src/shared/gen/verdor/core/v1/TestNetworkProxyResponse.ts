// Original file: proto/verdor/core/v1/config.proto

import type { Long } from '@grpc/proto-loader';

export interface TestNetworkProxyResponse {
  'ok'?: (boolean);
  'latencyMs'?: (number | string | Long);
  'httpStatus'?: (number);
  'effectiveMode'?: (string);
  'resolvedRoute'?: (string);
  'errorReason'?: (string);
  'message'?: (string);
  'detail'?: (string);
}

export interface TestNetworkProxyResponse__Output {
  'ok': (boolean);
  'latencyMs': (string);
  'httpStatus': (number);
  'effectiveMode': (string);
  'resolvedRoute': (string);
  'errorReason': (string);
  'message': (string);
  'detail': (string);
}
