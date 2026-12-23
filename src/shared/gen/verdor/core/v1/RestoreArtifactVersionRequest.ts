// Original file: proto/verdor/core/v1/artifact.proto

import type { Long } from '@grpc/proto-loader';

export interface RestoreArtifactVersionRequest {
  'artifactId'?: (string);
  'targetVersion'?: (number | string | Long);
  'baseVersion'?: (number | string | Long);
  'sessionId'?: (string);
  'note'?: (string);
}

export interface RestoreArtifactVersionRequest__Output {
  'artifactId': (string);
  'targetVersion': (string);
  'baseVersion': (string);
  'sessionId': (string);
  'note': (string);
}
