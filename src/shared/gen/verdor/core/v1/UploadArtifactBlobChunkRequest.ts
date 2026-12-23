// Original file: proto/verdor/core/v1/artifact.proto

import type { Long } from '@grpc/proto-loader';

export interface UploadArtifactBlobChunkRequest {
  'uploadId'?: (string);
  'offset'?: (number | string | Long);
  'chunk'?: (Buffer | Uint8Array | string);
  'totalBytes'?: (number | string | Long);
  'expectedSha256'?: (string);
  'isFinal'?: (boolean);
}

export interface UploadArtifactBlobChunkRequest__Output {
  'uploadId': (string);
  'offset': (string);
  'chunk': (Buffer);
  'totalBytes': (string);
  'expectedSha256': (string);
  'isFinal': (boolean);
}
