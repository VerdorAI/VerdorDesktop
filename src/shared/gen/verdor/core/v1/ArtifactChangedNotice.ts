// Original file: proto/verdor/core/v1/notice.proto

import type { Long } from '@grpc/proto-loader';

export interface ArtifactChangedNotice {
  'artifactId'?: (string);
  'projectId'?: (string);
  'sessionId'?: (string);
  'action'?: (string);
  'typeName'?: (string);
  'title'?: (string);
  'headVersion'?: (number | string | Long);
  'seenVersion'?: (number | string | Long);
}

export interface ArtifactChangedNotice__Output {
  'artifactId': (string);
  'projectId': (string);
  'sessionId': (string);
  'action': (string);
  'typeName': (string);
  'title': (string);
  'headVersion': (string);
  'seenVersion': (string);
}
