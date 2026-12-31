// Original file: proto/verdor/core/v1/session.proto

import type { ArchiveRecoveryMode as _verdor_core_v1_ArchiveRecoveryMode, ArchiveRecoveryMode__Output as _verdor_core_v1_ArchiveRecoveryMode__Output } from '../../../verdor/core/v1/ArchiveRecoveryMode';

export interface UnarchiveSessionRequest {
  'sessionId'?: (string);
  'recoveryMode'?: (_verdor_core_v1_ArchiveRecoveryMode);
  'targetBranch'?: (string);
  'recloneTempClones'?: (boolean);
}

export interface UnarchiveSessionRequest__Output {
  'sessionId': (string);
  'recoveryMode': (_verdor_core_v1_ArchiveRecoveryMode__Output);
  'targetBranch': (string);
  'recloneTempClones': (boolean);
}
