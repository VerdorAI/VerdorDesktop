// Original file: proto/verdor/core/v1/session.proto

import type { Long } from '@grpc/proto-loader';

export interface UpdateSessionMetadataRequest {
  'sessionId'?: (string);
  'title'?: (string);
  'updateMountedRepos'?: (boolean);
  'repoIds'?: (string)[];
  'updateTags'?: (boolean);
  'tagIds'?: (string)[];
  'pinned'?: (boolean);
  'lastReadSeq'?: (number | string | Long);
  '_title'?: "title";
  '_pinned'?: "pinned";
  '_lastReadSeq'?: "lastReadSeq";
}

export interface UpdateSessionMetadataRequest__Output {
  'sessionId': (string);
  'title'?: (string);
  'updateMountedRepos': (boolean);
  'repoIds': (string)[];
  'updateTags': (boolean);
  'tagIds': (string)[];
  'pinned'?: (boolean);
  'lastReadSeq'?: (string);
  '_title'?: "title";
  '_pinned'?: "pinned";
  '_lastReadSeq'?: "lastReadSeq";
}
