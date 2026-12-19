// Original file: proto/verdor/core/v1/project.proto

import type { Long } from '@grpc/proto-loader';

export interface WorkspacePreset {
  'workspaceId'?: (string);
  'name'?: (string);
  'repoIds'?: (string)[];
  'revision'?: (number | string | Long);
  'createdUnixMs'?: (number | string | Long);
  'updatedUnixMs'?: (number | string | Long);
  'description'?: (string);
  'pinned'?: (boolean);
}

export interface WorkspacePreset__Output {
  'workspaceId': (string);
  'name': (string);
  'repoIds': (string)[];
  'revision': (string);
  'createdUnixMs': (string);
  'updatedUnixMs': (string);
  'description': (string);
  'pinned': (boolean);
}
