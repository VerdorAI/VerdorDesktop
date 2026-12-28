// Original file: proto/verdor/core/v1/native_tool.proto

import type { CommentToolAction as _verdor_core_v1_CommentToolAction, CommentToolAction__Output as _verdor_core_v1_CommentToolAction__Output } from '../../../verdor/core/v1/CommentToolAction';

export interface CommentToolDetail {
  'action'?: (_verdor_core_v1_CommentToolAction);
  'artifactId'?: (string);
  'filePath'?: (string);
  'threadId'?: (string);
  'resolved'?: (boolean);
  'commentCount'?: (number);
  'targetKind'?: (string);
  'targetId'?: (string);
  'lineNumber'?: (number);
}

export interface CommentToolDetail__Output {
  'action': (_verdor_core_v1_CommentToolAction__Output);
  'artifactId': (string);
  'filePath': (string);
  'threadId': (string);
  'resolved': (boolean);
  'commentCount': (number);
  'targetKind': (string);
  'targetId': (string);
  'lineNumber': (number);
}
