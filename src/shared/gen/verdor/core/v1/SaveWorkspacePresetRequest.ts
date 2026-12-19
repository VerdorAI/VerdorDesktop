// Original file: proto/verdor/core/v1/project.proto

import type { Long } from '@grpc/proto-loader';

export interface SaveWorkspacePresetRequest {
  'workspaceId'?: (string);
  'expectedRevision'?: (number | string | Long);
  'name'?: (string);
  'repoIds'?: (string)[];
  'description'?: (string);
  'pinned'?: (boolean);
}

export interface SaveWorkspacePresetRequest__Output {
  'workspaceId': (string);
  'expectedRevision': (string);
  'name': (string);
  'repoIds': (string)[];
  'description': (string);
  'pinned': (boolean);
}
