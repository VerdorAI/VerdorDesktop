// Original file: proto/verdor/core/v1/session.proto

import type { SessionTagBinding as _verdor_core_v1_SessionTagBinding, SessionTagBinding__Output as _verdor_core_v1_SessionTagBinding__Output } from '../../../verdor/core/v1/SessionTagBinding';
import type { ArchiveGitMountSnapshot as _verdor_core_v1_ArchiveGitMountSnapshot, ArchiveGitMountSnapshot__Output as _verdor_core_v1_ArchiveGitMountSnapshot__Output } from '../../../verdor/core/v1/ArchiveGitMountSnapshot';
import type { ArchiveMainRepoNotice as _verdor_core_v1_ArchiveMainRepoNotice, ArchiveMainRepoNotice__Output as _verdor_core_v1_ArchiveMainRepoNotice__Output } from '../../../verdor/core/v1/ArchiveMainRepoNotice';
import type { ArchiveTempCloneSnapshot as _verdor_core_v1_ArchiveTempCloneSnapshot, ArchiveTempCloneSnapshot__Output as _verdor_core_v1_ArchiveTempCloneSnapshot__Output } from '../../../verdor/core/v1/ArchiveTempCloneSnapshot';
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
  'snapshotExpiresUnixMs'?: (number | string | Long);
  'snapshotPurgedUnixMs'?: (number | string | Long);
  'mainRepoNotices'?: (_verdor_core_v1_ArchiveMainRepoNotice)[];
  'tempCloneMounts'?: (_verdor_core_v1_ArchiveTempCloneSnapshot)[];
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
  'snapshotExpiresUnixMs': (string);
  'snapshotPurgedUnixMs': (string);
  'mainRepoNotices': (_verdor_core_v1_ArchiveMainRepoNotice__Output)[];
  'tempCloneMounts': (_verdor_core_v1_ArchiveTempCloneSnapshot__Output)[];
}
