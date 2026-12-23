// Original file: proto/verdor/core/v1/artifact.proto

import type { Long } from '@grpc/proto-loader';

export interface GetArtifactDiffRequest {
  'artifactId'?: (string);
  'fromVersion'?: (number | string | Long);
  'toVersion'?: (number | string | Long);
}

export interface GetArtifactDiffRequest__Output {
  'artifactId': (string);
  'fromVersion': (string);
  'toVersion': (string);
}
