// Original file: proto/verdor/core/v1/workspace.proto

import type { Long } from '@grpc/proto-loader';

export interface WatchWorkspaceDirsRequest {
  'workspaceRoot'?: (string);
  'relativeDirs'?: (string)[];
  'includeGitDir'?: (boolean);
  'subscriptionId'?: (string);
  'clientInstanceId'?: (string);
  'subscriptionRevision'?: (number | string | Long);
}

export interface WatchWorkspaceDirsRequest__Output {
  'workspaceRoot': (string);
  'relativeDirs': (string)[];
  'includeGitDir': (boolean);
  'subscriptionId': (string);
  'clientInstanceId': (string);
  'subscriptionRevision': (string);
}
