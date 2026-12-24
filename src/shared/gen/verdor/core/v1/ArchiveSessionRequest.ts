// Original file: proto/verdor/core/v1/session.proto

import type { ArchiveWorktreeAction as _verdor_core_v1_ArchiveWorktreeAction, ArchiveWorktreeAction__Output as _verdor_core_v1_ArchiveWorktreeAction__Output } from '../../../verdor/core/v1/ArchiveWorktreeAction';

export interface ArchiveSessionRequest {
  'sessionId'?: (string);
  'force'?: (boolean);
  'reclaimWorktree'?: (boolean);
  'worktreeAction'?: (_verdor_core_v1_ArchiveWorktreeAction);
  'confirmDiscardUntrackedOrUnsnapshotable'?: (boolean);
  'mountWorktreeActions'?: ({[key: string]: _verdor_core_v1_ArchiveWorktreeAction});
  'clearPendingDeliveries'?: (boolean);
}

export interface ArchiveSessionRequest__Output {
  'sessionId': (string);
  'force': (boolean);
  'reclaimWorktree': (boolean);
  'worktreeAction': (_verdor_core_v1_ArchiveWorktreeAction__Output);
  'confirmDiscardUntrackedOrUnsnapshotable': (boolean);
  'mountWorktreeActions': ({[key: string]: _verdor_core_v1_ArchiveWorktreeAction__Output});
  'clearPendingDeliveries': (boolean);
}
