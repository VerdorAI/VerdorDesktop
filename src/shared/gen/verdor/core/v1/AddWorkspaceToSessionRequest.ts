// Original file: proto/verdor/core/v1/project.proto

import type { Long } from '@grpc/proto-loader';

export interface AddWorkspaceToSessionRequest {
  'sessionId'?: (string);
  'expectedProjectId'?: (string);
  'workspaceId'?: (string);
  'expectedRevision'?: (number | string | Long);
}

export interface AddWorkspaceToSessionRequest__Output {
  'sessionId': (string);
  'expectedProjectId': (string);
  'workspaceId': (string);
  'expectedRevision': (string);
}
