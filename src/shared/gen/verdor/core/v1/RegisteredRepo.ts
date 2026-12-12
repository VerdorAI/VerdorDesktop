// Original file: proto/verdor/core/v1/project.proto

import type { Long } from '@grpc/proto-loader';

export interface RegisteredRepo {
  'repoId'?: (string);
  'displayName'?: (string);
  'originRootPath'?: (string);
  'description'?: (string);
  'tags'?: (string)[];
  'createdUnixMs'?: (number | string | Long);
  'updatedUnixMs'?: (number | string | Long);
  'revision'?: (number | string | Long);
}

export interface RegisteredRepo__Output {
  'repoId': (string);
  'displayName': (string);
  'originRootPath': (string);
  'description': (string);
  'tags': (string)[];
  'createdUnixMs': (string);
  'updatedUnixMs': (string);
  'revision': (string);
}
