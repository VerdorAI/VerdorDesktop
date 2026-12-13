// Original file: proto/verdor/core/v1/session.proto

import type { SessionSummary as _verdor_core_v1_SessionSummary, SessionSummary__Output as _verdor_core_v1_SessionSummary__Output } from '../../../verdor/core/v1/SessionSummary';
import type { ArchiveRecoveryMode as _verdor_core_v1_ArchiveRecoveryMode, ArchiveRecoveryMode__Output as _verdor_core_v1_ArchiveRecoveryMode__Output } from '../../../verdor/core/v1/ArchiveRecoveryMode';

export interface UnarchiveSessionResponse {
  'session'?: (_verdor_core_v1_SessionSummary | null);
  'appliedRecoveryMode'?: (_verdor_core_v1_ArchiveRecoveryMode);
  'recoveredWorktreePath'?: (string);
  'conflictFiles'?: (string)[];
}

export interface UnarchiveSessionResponse__Output {
  'session': (_verdor_core_v1_SessionSummary__Output | null);
  'appliedRecoveryMode': (_verdor_core_v1_ArchiveRecoveryMode__Output);
  'recoveredWorktreePath': (string);
  'conflictFiles': (string)[];
}
