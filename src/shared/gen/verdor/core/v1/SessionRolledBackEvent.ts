// Original file: proto/verdor/core/v1/session.proto

import type { RollbackMode as _verdor_core_v1_RollbackMode, RollbackMode__Output as _verdor_core_v1_RollbackMode__Output } from '../../../verdor/core/v1/RollbackMode';
import type { AttachmentContentBlock as _verdor_core_v1_AttachmentContentBlock, AttachmentContentBlock__Output as _verdor_core_v1_AttachmentContentBlock__Output } from '../../../verdor/core/v1/AttachmentContentBlock';

export interface SessionRolledBackEvent {
  'mode'?: (_verdor_core_v1_RollbackMode);
  'targetTurnId'?: (string);
  'rolledBackTurnIds'?: (string)[];
  'undoCount'?: (number);
  'redoCount'?: (number);
  'restoredPrompt'?: (string);
  'restoredMentions'?: (string)[];
  'restoredAttachments'?: (_verdor_core_v1_AttachmentContentBlock)[];
  'restoredFilesCount'?: (number);
  'skippedLargeFiles'?: (string)[];
}

export interface SessionRolledBackEvent__Output {
  'mode': (_verdor_core_v1_RollbackMode__Output);
  'targetTurnId': (string);
  'rolledBackTurnIds': (string)[];
  'undoCount': (number);
  'redoCount': (number);
  'restoredPrompt': (string);
  'restoredMentions': (string)[];
  'restoredAttachments': (_verdor_core_v1_AttachmentContentBlock__Output)[];
  'restoredFilesCount': (number);
  'skippedLargeFiles': (string)[];
}
