// Original file: proto/verdor/core/v1/artifact.proto

import type { Long } from '@grpc/proto-loader';

export interface ArtifactHoldState {
  'artifactId'?: (string);
  'sessionId'?: (string);
  'turnId'?: (string);
  'pieces'?: (string)[];
  'updatedUnixMs'?: (number | string | Long);
}

export interface ArtifactHoldState__Output {
  'artifactId': (string);
  'sessionId': (string);
  'turnId': (string);
  'pieces': (string)[];
  'updatedUnixMs': (string);
}
