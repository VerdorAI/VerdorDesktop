// Original file: proto/verdor/core/v1/session.proto

import type { Long } from '@grpc/proto-loader';

export interface SessionTagDefinition {
  'tagId'?: (string);
  'name'?: (string);
  'icon'?: (string);
  'colorToken'?: (string);
  'createdUnixMs'?: (number | string | Long);
  'updatedUnixMs'?: (number | string | Long);
  'sessionCount'?: (number);
  'repoCount'?: (number);
}

export interface SessionTagDefinition__Output {
  'tagId': (string);
  'name': (string);
  'icon': (string);
  'colorToken': (string);
  'createdUnixMs': (string);
  'updatedUnixMs': (string);
  'sessionCount': (number);
  'repoCount': (number);
}
