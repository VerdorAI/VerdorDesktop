// Original file: proto/verdor/core/v1/artifact.proto

import type { Long } from '@grpc/proto-loader';

export interface UploadArtifactBlobChunkResponse {
  'uploadId'?: (string);
  'receivedBytes'?: (number | string | Long);
  'finalized'?: (boolean);
  'blobSha256'?: (string);
  'sizeBytes'?: (number | string | Long);
}

export interface UploadArtifactBlobChunkResponse__Output {
  'uploadId': (string);
  'receivedBytes': (string);
  'finalized': (boolean);
  'blobSha256': (string);
  'sizeBytes': (string);
}
