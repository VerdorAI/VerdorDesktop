// Original file: proto/verdor/core/v1/artifact.proto

import type { CommentAuthorKind as _verdor_core_v1_CommentAuthorKind, CommentAuthorKind__Output as _verdor_core_v1_CommentAuthorKind__Output } from '../../../verdor/core/v1/CommentAuthorKind';
import type { Long } from '@grpc/proto-loader';

export interface CommentEntry {
  'commentId'?: (string);
  'threadId'?: (string);
  'seq'?: (number);
  'authorKind'?: (_verdor_core_v1_CommentAuthorKind);
  'authorSessionId'?: (string);
  'body'?: (string);
  'sentUnixMs'?: (number | string | Long);
  'createdUnixMs'?: (number | string | Long);
}

export interface CommentEntry__Output {
  'commentId': (string);
  'threadId': (string);
  'seq': (number);
  'authorKind': (_verdor_core_v1_CommentAuthorKind__Output);
  'authorSessionId': (string);
  'body': (string);
  'sentUnixMs': (string);
  'createdUnixMs': (string);
}
