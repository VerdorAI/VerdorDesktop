// Original file: proto/verdor/core/v1/session.proto

import type { StoredMessage as _verdor_core_v1_StoredMessage, StoredMessage__Output as _verdor_core_v1_StoredMessage__Output } from '../../../verdor/core/v1/StoredMessage';
import type { RollbackMode as _verdor_core_v1_RollbackMode, RollbackMode__Output as _verdor_core_v1_RollbackMode__Output } from '../../../verdor/core/v1/RollbackMode';

export interface SessionRedoneEvent {
  'restoredMessages'?: (_verdor_core_v1_StoredMessage)[];
  'undoCount'?: (number);
  'redoCount'?: (number);
  'mode'?: (_verdor_core_v1_RollbackMode);
  'restoredFilesCount'?: (number);
}

export interface SessionRedoneEvent__Output {
  'restoredMessages': (_verdor_core_v1_StoredMessage__Output)[];
  'undoCount': (number);
  'redoCount': (number);
  'mode': (_verdor_core_v1_RollbackMode__Output);
  'restoredFilesCount': (number);
}
