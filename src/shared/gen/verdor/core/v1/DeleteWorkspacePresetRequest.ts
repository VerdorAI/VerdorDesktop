// Original file: proto/verdor/core/v1/project.proto

import type { Long } from '@grpc/proto-loader';

export interface DeleteWorkspacePresetRequest {
  'workspaceId'?: (string);
  'expectedRevision'?: (number | string | Long);
}

export interface DeleteWorkspacePresetRequest__Output {
  'workspaceId': (string);
  'expectedRevision': (string);
}
