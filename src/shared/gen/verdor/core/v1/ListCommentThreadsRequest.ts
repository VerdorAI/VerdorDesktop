// Original file: proto/verdor/core/v1/artifact.proto

import type { CommentTargetKind as _verdor_core_v1_CommentTargetKind, CommentTargetKind__Output as _verdor_core_v1_CommentTargetKind__Output } from '../../../verdor/core/v1/CommentTargetKind';

export interface ListCommentThreadsRequest {
  'targetKind'?: (_verdor_core_v1_CommentTargetKind);
  'targetId'?: (string);
  'creatorSessionId'?: (string);
  'includeResolved'?: (boolean);
  'onlyUnsent'?: (boolean);
}

export interface ListCommentThreadsRequest__Output {
  'targetKind': (_verdor_core_v1_CommentTargetKind__Output);
  'targetId': (string);
  'creatorSessionId': (string);
  'includeResolved': (boolean);
  'onlyUnsent': (boolean);
}
