// Original file: proto/verdor/core/v1/workspace.proto

import type { Long } from '@grpc/proto-loader';

export interface DirectoryEntry {
  'name'?: (string);
  'path'?: (string);
  'isDir'?: (boolean);
  'sizeBytes'?: (number | string | Long);
  'modTimeUnixMs'?: (number | string | Long);
  'isIgnored'?: (boolean);
  'gitStatus'?: (string);
}

export interface DirectoryEntry__Output {
  'name': (string);
  'path': (string);
  'isDir': (boolean);
  'sizeBytes': (string);
  'modTimeUnixMs': (string);
  'isIgnored': (boolean);
  'gitStatus': (string);
}
