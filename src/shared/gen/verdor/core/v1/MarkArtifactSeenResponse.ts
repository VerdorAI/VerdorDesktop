// Original file: proto/verdor/core/v1/artifact.proto

import type { Long } from '@grpc/proto-loader';

export interface MarkArtifactSeenResponse {
  'artifactId'?: (string);
  'seenVersion'?: (number | string | Long);
}

export interface MarkArtifactSeenResponse__Output {
  'artifactId': (string);
  'seenVersion': (string);
}
