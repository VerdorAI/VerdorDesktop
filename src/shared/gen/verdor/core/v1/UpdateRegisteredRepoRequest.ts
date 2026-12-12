// Original file: proto/verdor/core/v1/project.proto

import type { Long } from '@grpc/proto-loader';

export interface UpdateRegisteredRepoRequest {
  'repoId'?: (string);
  'displayName'?: (string);
  'originRootPath'?: (string);
  'description'?: (string);
  'tags'?: (string)[];
  'updateTags'?: (boolean);
  'expectedRevision'?: (number | string | Long);
}

export interface UpdateRegisteredRepoRequest__Output {
  'repoId': (string);
  'displayName': (string);
  'originRootPath': (string);
  'description': (string);
  'tags': (string)[];
  'updateTags': (boolean);
  'expectedRevision': (string);
}
