// Original file: proto/verdor/core/v1/artifact.proto

import type { Long } from '@grpc/proto-loader';

export interface EraseArtifactResponse {
  'erased'?: (boolean);
  'purgedBlobs'?: (number | string | Long);
}

export interface EraseArtifactResponse__Output {
  'erased': (boolean);
  'purgedBlobs': (string);
}
