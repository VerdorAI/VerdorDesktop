// Original file: proto/verdor/core/v1/session.proto

import type { ArchiveRiskLevel as _verdor_core_v1_ArchiveRiskLevel, ArchiveRiskLevel__Output as _verdor_core_v1_ArchiveRiskLevel__Output } from '../../../verdor/core/v1/ArchiveRiskLevel';
import type { ArchiveMainRepoNotice as _verdor_core_v1_ArchiveMainRepoNotice, ArchiveMainRepoNotice__Output as _verdor_core_v1_ArchiveMainRepoNotice__Output } from '../../../verdor/core/v1/ArchiveMainRepoNotice';
import type { ArchiveWorktreePreview as _verdor_core_v1_ArchiveWorktreePreview, ArchiveWorktreePreview__Output as _verdor_core_v1_ArchiveWorktreePreview__Output } from '../../../verdor/core/v1/ArchiveWorktreePreview';
import type { ArchiveTempClonePreview as _verdor_core_v1_ArchiveTempClonePreview, ArchiveTempClonePreview__Output as _verdor_core_v1_ArchiveTempClonePreview__Output } from '../../../verdor/core/v1/ArchiveTempClonePreview';

export interface ArchiveSessionPreviewItem {
  'sessionId'?: (string);
  'title'?: (string);
  'pinned'?: (boolean);
  'alreadyArchived'?: (boolean);
  'highestRisk'?: (_verdor_core_v1_ArchiveRiskLevel);
  'isRunning'?: (boolean);
  'activeSubsessionCount'?: (number);
  'pendingApprovalCount'?: (number);
  'pendingDeliveryCount'?: (number);
  'sessionBackgroundTaskCount'?: (number);
  'totalSubsessionCount'?: (number);
  'hasBrowserSession'?: (boolean);
  'mainRepos'?: (_verdor_core_v1_ArchiveMainRepoNotice)[];
  'worktrees'?: (_verdor_core_v1_ArchiveWorktreePreview)[];
  'tempCloneMounts'?: (_verdor_core_v1_ArchiveTempClonePreview)[];
}

export interface ArchiveSessionPreviewItem__Output {
  'sessionId': (string);
  'title': (string);
  'pinned': (boolean);
  'alreadyArchived': (boolean);
  'highestRisk': (_verdor_core_v1_ArchiveRiskLevel__Output);
  'isRunning': (boolean);
  'activeSubsessionCount': (number);
  'pendingApprovalCount': (number);
  'pendingDeliveryCount': (number);
  'sessionBackgroundTaskCount': (number);
  'totalSubsessionCount': (number);
  'hasBrowserSession': (boolean);
  'mainRepos': (_verdor_core_v1_ArchiveMainRepoNotice__Output)[];
  'worktrees': (_verdor_core_v1_ArchiveWorktreePreview__Output)[];
  'tempCloneMounts': (_verdor_core_v1_ArchiveTempClonePreview__Output)[];
}
