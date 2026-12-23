// Original file: proto/verdor/core/v1/artifact.proto

import type { Long } from '@grpc/proto-loader';

export interface GetArtifactVersionRequest {
  'artifactId'?: (string);
  'version'?: (number | string | Long);
}

export interface GetArtifactVersionRequest__Output {
  'artifactId': (string);
  'version': (string);
}
