// Original file: proto/verdor/core/v1/artifact.proto

import type { Long } from '@grpc/proto-loader';

export interface PullArtifactBlobResponse {
  'blobSha256'?: (string);
  'offset'?: (number | string | Long);
  'totalBytes'?: (number | string | Long);
  'chunk'?: (Buffer | Uint8Array | string);
  'eof'?: (boolean);
}

export interface PullArtifactBlobResponse__Output {
  'blobSha256': (string);
  'offset': (string);
  'totalBytes': (string);
  'chunk': (Buffer);
  'eof': (boolean);
}
