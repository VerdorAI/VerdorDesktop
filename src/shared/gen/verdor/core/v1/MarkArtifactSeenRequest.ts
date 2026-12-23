// Original file: proto/verdor/core/v1/artifact.proto

import type { Long } from '@grpc/proto-loader';

export interface MarkArtifactSeenRequest {
  'artifactId'?: (string);
  'version'?: (number | string | Long);
}

export interface MarkArtifactSeenRequest__Output {
  'artifactId': (string);
  'version': (string);
}
