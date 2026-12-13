// Original file: proto/verdor/core/v1/plugin.proto

import type { Long } from '@grpc/proto-loader';

export interface MarketArtifactSpec {
  'target'?: (string);
  'format'?: (string);
  'url'?: (string);
  'sha256'?: (string);
  'sizeBytes'?: (number | string | Long);
  'mirrorUrl'?: (string);
}

export interface MarketArtifactSpec__Output {
  'target': (string);
  'format': (string);
  'url': (string);
  'sha256': (string);
  'sizeBytes': (string);
  'mirrorUrl': (string);
}
