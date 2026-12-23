// Original file: proto/verdor/core/v1/artifact.proto

import type { Long } from '@grpc/proto-loader';

export interface PurgeExpiredArtifactsResponse {
  'purgedArtifacts'?: (number | string | Long);
  'purgedBlobs'?: (number | string | Long);
  'reclaimedBytes'?: (number | string | Long);
}

export interface PurgeExpiredArtifactsResponse__Output {
  'purgedArtifacts': (string);
  'purgedBlobs': (string);
  'reclaimedBytes': (string);
}
