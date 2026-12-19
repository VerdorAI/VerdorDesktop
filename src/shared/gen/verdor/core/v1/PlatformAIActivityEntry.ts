// Original file: proto/verdor/core/v1/config.proto

import type { Long } from '@grpc/proto-loader';

export interface PlatformAIActivityEntry {
  'id'?: (string);
  'feature'?: (string);
  'status'?: (string);
  'trigger'?: (string);
  'providerId'?: (string);
  'modelId'?: (string);
  'latencyMs'?: (number | string | Long);
  'inputTokens'?: (number | string | Long);
  'outputTokens'?: (number | string | Long);
  'errorCode'?: (string);
  'message'?: (string);
  'timestampUnixMs'?: (number | string | Long);
  'includedFeatures'?: (string)[];
}

export interface PlatformAIActivityEntry__Output {
  'id': (string);
  'feature': (string);
  'status': (string);
  'trigger': (string);
  'providerId': (string);
  'modelId': (string);
  'latencyMs': (string);
  'inputTokens': (string);
  'outputTokens': (string);
  'errorCode': (string);
  'message': (string);
  'timestampUnixMs': (string);
  'includedFeatures': (string)[];
}
