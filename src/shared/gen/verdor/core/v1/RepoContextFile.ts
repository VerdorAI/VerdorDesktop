// Original file: proto/verdor/core/v1/project.proto

import type { Long } from '@grpc/proto-loader';

export interface RepoContextFile {
  'name'?: (string);
  'path'?: (string);
  'sizeBytes'?: (number | string | Long);
}

export interface RepoContextFile__Output {
  'name': (string);
  'path': (string);
  'sizeBytes': (string);
}
