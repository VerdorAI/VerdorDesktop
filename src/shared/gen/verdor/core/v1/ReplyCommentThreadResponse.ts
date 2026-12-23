// Original file: proto/verdor/core/v1/artifact.proto

import type { CommentThread as _verdor_core_v1_CommentThread, CommentThread__Output as _verdor_core_v1_CommentThread__Output } from '../../../verdor/core/v1/CommentThread';
import type { CommentEntry as _verdor_core_v1_CommentEntry, CommentEntry__Output as _verdor_core_v1_CommentEntry__Output } from '../../../verdor/core/v1/CommentEntry';

export interface ReplyCommentThreadResponse {
  'thread'?: (_verdor_core_v1_CommentThread | null);
  'entry'?: (_verdor_core_v1_CommentEntry | null);
}

export interface ReplyCommentThreadResponse__Output {
  'thread': (_verdor_core_v1_CommentThread__Output | null);
  'entry': (_verdor_core_v1_CommentEntry__Output | null);
}
