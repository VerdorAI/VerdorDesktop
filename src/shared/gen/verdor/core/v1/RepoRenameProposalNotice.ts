// Original file: proto/verdor/core/v1/notice.proto

import type { Long } from '@grpc/proto-loader';

export interface RepoRenameProposalNotice {
  'sessionId'?: (string);
  'repoId'?: (string);
  'proposalId'?: (string);
  'revision'?: (number | string | Long);
  'currentName'?: (string);
  'suggestedName'?: (string);
  'expiresUnixMs'?: (number | string | Long);
}

export interface RepoRenameProposalNotice__Output {
  'sessionId': (string);
  'repoId': (string);
  'proposalId': (string);
  'revision': (string);
  'currentName': (string);
  'suggestedName': (string);
  'expiresUnixMs': (string);
}
