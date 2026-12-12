// Original file: proto/verdor/core/v1/project.proto

import type { Long } from '@grpc/proto-loader';

export interface ApplyRepoNameRequest {
  'repoId'?: (string);
  'expectedRevision'?: (number | string | Long);
  'displayName'?: (string);
  'proposalId'?: (string);
}

export interface ApplyRepoNameRequest__Output {
  'repoId': (string);
  'expectedRevision': (string);
  'displayName': (string);
  'proposalId': (string);
}
