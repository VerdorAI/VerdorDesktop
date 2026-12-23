// Original file: proto/verdor/core/v1/artifact.proto

import type { Long } from '@grpc/proto-loader';

export interface PullArtifactBlobRequest {
  'blobSha256'?: (string);
  'offset'?: (number | string | Long);
  'chunkBytes'?: (number);
}

export interface PullArtifactBlobRequest__Output {
  'blobSha256': (string);
  'offset': (string);
  'chunkBytes': (number);
}
