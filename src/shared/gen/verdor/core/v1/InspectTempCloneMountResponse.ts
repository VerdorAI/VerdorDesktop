// Original file: proto/verdor/core/v1/project.proto

import type { Long } from '@grpc/proto-loader';

export interface InspectTempCloneMountResponse {
  'mountId'?: (string);
  'remoteUrl'?: (string);
  'activeBranch'?: (string);
  'headCommitSha'?: (string);
  'dirtyFileCount'?: (number);
  'unpushedCommitCount'?: (number);
  'stashCount'?: (number);
  'inspectFailed'?: (boolean);
  'hasUnsavedChanges'?: (boolean);
  'diskUsageBytes'?: (number | string | Long);
}

export interface InspectTempCloneMountResponse__Output {
  'mountId': (string);
  'remoteUrl': (string);
  'activeBranch': (string);
  'headCommitSha': (string);
  'dirtyFileCount': (number);
  'unpushedCommitCount': (number);
  'stashCount': (number);
  'inspectFailed': (boolean);
  'hasUnsavedChanges': (boolean);
  'diskUsageBytes': (string);
}
