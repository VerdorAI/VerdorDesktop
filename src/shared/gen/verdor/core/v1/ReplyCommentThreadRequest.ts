// Original file: proto/verdor/core/v1/artifact.proto

import type { CommentAuthorKind as _verdor_core_v1_CommentAuthorKind, CommentAuthorKind__Output as _verdor_core_v1_CommentAuthorKind__Output } from '../../../verdor/core/v1/CommentAuthorKind';

export interface ReplyCommentThreadRequest {
  'threadId'?: (string);
  'authorKind'?: (_verdor_core_v1_CommentAuthorKind);
  'authorSessionId'?: (string);
  'body'?: (string);
}

export interface ReplyCommentThreadRequest__Output {
  'threadId': (string);
  'authorKind': (_verdor_core_v1_CommentAuthorKind__Output);
  'authorSessionId': (string);
  'body': (string);
}
