// Original file: proto/verdor/core/v1/session.proto

import type { Long } from '@grpc/proto-loader';

export interface SessionForkPoint {
  'entryId'?: (string);
  'parentId'?: (string);
  'text'?: (string);
  'timestampUnixMs'?: (number | string | Long);
  'isActiveLeaf'?: (boolean);
}

export interface SessionForkPoint__Output {
  'entryId': (string);
  'parentId': (string);
  'text': (string);
  'timestampUnixMs': (string);
  'isActiveLeaf': (boolean);
}
