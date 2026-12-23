// Original file: proto/verdor/core/v1/artifact.proto

import type { Long } from '@grpc/proto-loader';

export interface ArtifactVersionFile {
  'path'?: (string);
  'blobSha256'?: (string);
  'sizeBytes'?: (number | string | Long);
  'mimeType'?: (string);
}

export interface ArtifactVersionFile__Output {
  'path': (string);
  'blobSha256': (string);
  'sizeBytes': (string);
  'mimeType': (string);
}
