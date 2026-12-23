// Original file: proto/verdor/core/v1/artifact.proto

import type { CommentTargetKind as _verdor_core_v1_CommentTargetKind, CommentTargetKind__Output as _verdor_core_v1_CommentTargetKind__Output } from '../../../verdor/core/v1/CommentTargetKind';
import type { CommentAnchor as _verdor_core_v1_CommentAnchor, CommentAnchor__Output as _verdor_core_v1_CommentAnchor__Output } from '../../../verdor/core/v1/CommentAnchor';

export interface CreateCommentThreadRequest {
  'targetKind'?: (_verdor_core_v1_CommentTargetKind);
  'targetId'?: (string);
  'creatorSessionId'?: (string);
  'anchor'?: (_verdor_core_v1_CommentAnchor | null);
  'body'?: (string);
}

export interface CreateCommentThreadRequest__Output {
  'targetKind': (_verdor_core_v1_CommentTargetKind__Output);
  'targetId': (string);
  'creatorSessionId': (string);
  'anchor': (_verdor_core_v1_CommentAnchor__Output | null);
  'body': (string);
}
