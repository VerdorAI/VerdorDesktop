// Original file: proto/verdor/core/v1/artifact.proto

import type { Long } from '@grpc/proto-loader';

export interface ArtifactWritingEvent {
  'artifactId'?: (string);
  'sessionId'?: (string);
  'turnId'?: (string);
  'callId'?: (string);
  'place'?: (string);
  'path'?: (string);
  'live'?: (boolean);
  'timestampUnixMs'?: (number | string | Long);
}

export interface ArtifactWritingEvent__Output {
  'artifactId': (string);
  'sessionId': (string);
  'turnId': (string);
  'callId': (string);
  'place': (string);
  'path': (string);
  'live': (boolean);
  'timestampUnixMs': (string);
}
