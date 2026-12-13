// Original file: proto/verdor/core/v1/workspace.proto

import type { Long } from '@grpc/proto-loader';

export interface WriteWorkspaceFileResponse {
  'totalBytes'?: (number | string | Long);
  'sha256'?: (string);
}

export interface WriteWorkspaceFileResponse__Output {
  'totalBytes': (string);
  'sha256': (string);
}
