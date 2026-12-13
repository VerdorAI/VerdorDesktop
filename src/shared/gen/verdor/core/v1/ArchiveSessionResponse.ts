// Original file: proto/verdor/core/v1/session.proto

import type { SessionSummary as _verdor_core_v1_SessionSummary, SessionSummary__Output as _verdor_core_v1_SessionSummary__Output } from '../../../verdor/core/v1/SessionSummary';
import type { SessionArchiveSnapshot as _verdor_core_v1_SessionArchiveSnapshot, SessionArchiveSnapshot__Output as _verdor_core_v1_SessionArchiveSnapshot__Output } from '../../../verdor/core/v1/SessionArchiveSnapshot';

export interface ArchiveSessionResponse {
  'session'?: (_verdor_core_v1_SessionSummary | null);
  'snapshot'?: (_verdor_core_v1_SessionArchiveSnapshot | null);
  'worktreeReclaimed'?: (boolean);
  'archivedSubsessionCount'?: (number);
}

export interface ArchiveSessionResponse__Output {
  'session': (_verdor_core_v1_SessionSummary__Output | null);
  'snapshot': (_verdor_core_v1_SessionArchiveSnapshot__Output | null);
  'worktreeReclaimed': (boolean);
  'archivedSubsessionCount': (number);
}
