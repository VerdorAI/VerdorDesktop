// Original file: proto/verdor/core/v1/session.proto

import type { SessionTagBinding as _verdor_core_v1_SessionTagBinding, SessionTagBinding__Output as _verdor_core_v1_SessionTagBinding__Output } from '../../../verdor/core/v1/SessionTagBinding';
import type { ArchiveGitMountSnapshot as _verdor_core_v1_ArchiveGitMountSnapshot, ArchiveGitMountSnapshot__Output as _verdor_core_v1_ArchiveGitMountSnapshot__Output } from '../../../verdor/core/v1/ArchiveGitMountSnapshot';
import type { Long } from '@grpc/proto-loader';

export interface SessionArchiveSnapshot {
  'sessionId'?: (string);
  'archivedUnixMs'?: (number | string | Long);
  'archiveReason'?: (string);
  'frozenTitle'?: (string);
  'turnCount'?: (number);
  'messageCount'?: (number);
  'frozenLatestSeq'?: (number | string | Long);
  'lastAssistantExcerpt'?: (string);
  'frozenTags'?: (_verdor_core_v1_SessionTagBinding)[];
  'gitMounts'?: (_verdor_core_v1_ArchiveGitMountSnapshot)[];
  'archivedSubsessionCount'?: (number);
}

export interface SessionArchiveSnapshot__Output {
  'sessionId': (string);
  'archivedUnixMs': (string);
  'archiveReason': (string);
  'frozenTitle': (string);
  'turnCount': (number);
  'messageCount': (number);
  'frozenLatestSeq': (string);
  'lastAssistantExcerpt': (string);
  'frozenTags': (_verdor_core_v1_SessionTagBinding__Output)[];
  'gitMounts': (_verdor_core_v1_ArchiveGitMountSnapshot__Output)[];
  'archivedSubsessionCount': (number);
}
