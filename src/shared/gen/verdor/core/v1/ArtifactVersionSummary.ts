// Original file: proto/verdor/core/v1/artifact.proto

import type { Long } from '@grpc/proto-loader';

export interface ArtifactVersionSummary {
  'artifactId'?: (string);
  'version'?: (number | string | Long);
  'typeName'?: (string);
  'formatVersion'?: (number);
  'authorSessionId'?: (string);
  'note'?: (string);
  'fileCount'?: (number);
  'totalBytes'?: (number | string | Long);
  'createdUnixMs'?: (number | string | Long);
}

export interface ArtifactVersionSummary__Output {
  'artifactId': (string);
  'version': (string);
  'typeName': (string);
  'formatVersion': (number);
  'authorSessionId': (string);
  'note': (string);
  'fileCount': (number);
  'totalBytes': (string);
  'createdUnixMs': (string);
}
