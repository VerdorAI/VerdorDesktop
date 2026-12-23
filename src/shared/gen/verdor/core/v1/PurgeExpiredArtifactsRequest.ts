// Original file: proto/verdor/core/v1/artifact.proto

import type { Long } from '@grpc/proto-loader';

export interface PurgeExpiredArtifactsRequest {
  'retentionMs'?: (number | string | Long);
}

export interface PurgeExpiredArtifactsRequest__Output {
  'retentionMs': (string);
}
