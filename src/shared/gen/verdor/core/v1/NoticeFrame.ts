// Original file: proto/verdor/core/v1/notice.proto

import type { NoticeHeartbeat as _verdor_core_v1_NoticeHeartbeat, NoticeHeartbeat__Output as _verdor_core_v1_NoticeHeartbeat__Output } from '../../../verdor/core/v1/NoticeHeartbeat';
import type { SessionChangedNotice as _verdor_core_v1_SessionChangedNotice, SessionChangedNotice__Output as _verdor_core_v1_SessionChangedNotice__Output } from '../../../verdor/core/v1/SessionChangedNotice';
import type { ApprovalPendingNotice as _verdor_core_v1_ApprovalPendingNotice, ApprovalPendingNotice__Output as _verdor_core_v1_ApprovalPendingNotice__Output } from '../../../verdor/core/v1/ApprovalPendingNotice';
import type { ApprovalResolvedNotice as _verdor_core_v1_ApprovalResolvedNotice, ApprovalResolvedNotice__Output as _verdor_core_v1_ApprovalResolvedNotice__Output } from '../../../verdor/core/v1/ApprovalResolvedNotice';
import type { BackgroundTaskNotice as _verdor_core_v1_BackgroundTaskNotice, BackgroundTaskNotice__Output as _verdor_core_v1_BackgroundTaskNotice__Output } from '../../../verdor/core/v1/BackgroundTaskNotice';
import type { DaemonStatusNotice as _verdor_core_v1_DaemonStatusNotice, DaemonStatusNotice__Output as _verdor_core_v1_DaemonStatusNotice__Output } from '../../../verdor/core/v1/DaemonStatusNotice';
import type { PluginStateChangedNotice as _verdor_core_v1_PluginStateChangedNotice, PluginStateChangedNotice__Output as _verdor_core_v1_PluginStateChangedNotice__Output } from '../../../verdor/core/v1/PluginStateChangedNotice';
import type { PluginUiEffectNotice as _verdor_core_v1_PluginUiEffectNotice, PluginUiEffectNotice__Output as _verdor_core_v1_PluginUiEffectNotice__Output } from '../../../verdor/core/v1/PluginUiEffectNotice';
import type { PluginViewPatchedNotice as _verdor_core_v1_PluginViewPatchedNotice, PluginViewPatchedNotice__Output as _verdor_core_v1_PluginViewPatchedNotice__Output } from '../../../verdor/core/v1/PluginViewPatchedNotice';
import type { WorkspaceFsChangedNotice as _verdor_core_v1_WorkspaceFsChangedNotice, WorkspaceFsChangedNotice__Output as _verdor_core_v1_WorkspaceFsChangedNotice__Output } from '../../../verdor/core/v1/WorkspaceFsChangedNotice';
import type { ProjectTopologyChangedNotice as _verdor_core_v1_ProjectTopologyChangedNotice, ProjectTopologyChangedNotice__Output as _verdor_core_v1_ProjectTopologyChangedNotice__Output } from '../../../verdor/core/v1/ProjectTopologyChangedNotice';
import type { SubSessionChangedNotice as _verdor_core_v1_SubSessionChangedNotice, SubSessionChangedNotice__Output as _verdor_core_v1_SubSessionChangedNotice__Output } from '../../../verdor/core/v1/SubSessionChangedNotice';
import type { DaemonUpdateNotice as _verdor_core_v1_DaemonUpdateNotice, DaemonUpdateNotice__Output as _verdor_core_v1_DaemonUpdateNotice__Output } from '../../../verdor/core/v1/DaemonUpdateNotice';
import type { RepoDescriptionNotice as _verdor_core_v1_RepoDescriptionNotice, RepoDescriptionNotice__Output as _verdor_core_v1_RepoDescriptionNotice__Output } from '../../../verdor/core/v1/RepoDescriptionNotice';
import type { RepoRenameProposalNotice as _verdor_core_v1_RepoRenameProposalNotice, RepoRenameProposalNotice__Output as _verdor_core_v1_RepoRenameProposalNotice__Output } from '../../../verdor/core/v1/RepoRenameProposalNotice';
import type { QuotaThresholdNotice as _verdor_core_v1_QuotaThresholdNotice, QuotaThresholdNotice__Output as _verdor_core_v1_QuotaThresholdNotice__Output } from '../../../verdor/core/v1/QuotaThresholdNotice';
import type { NoticeGapEvent as _verdor_core_v1_NoticeGapEvent, NoticeGapEvent__Output as _verdor_core_v1_NoticeGapEvent__Output } from '../../../verdor/core/v1/NoticeGapEvent';
import type { ConfigChangedNotice as _verdor_core_v1_ConfigChangedNotice, ConfigChangedNotice__Output as _verdor_core_v1_ConfigChangedNotice__Output } from '../../../verdor/core/v1/ConfigChangedNotice';
import type { HarnessCatalogChangedNotice as _verdor_core_v1_HarnessCatalogChangedNotice, HarnessCatalogChangedNotice__Output as _verdor_core_v1_HarnessCatalogChangedNotice__Output } from '../../../verdor/core/v1/HarnessCatalogChangedNotice';
import type { RepoLibraryChangedNotice as _verdor_core_v1_RepoLibraryChangedNotice, RepoLibraryChangedNotice__Output as _verdor_core_v1_RepoLibraryChangedNotice__Output } from '../../../verdor/core/v1/RepoLibraryChangedNotice';
import type { BrowserControlStateNotice as _verdor_core_v1_BrowserControlStateNotice, BrowserControlStateNotice__Output as _verdor_core_v1_BrowserControlStateNotice__Output } from '../../../verdor/core/v1/BrowserControlStateNotice';
import type { PluginActionApprovalNotice as _verdor_core_v1_PluginActionApprovalNotice, PluginActionApprovalNotice__Output as _verdor_core_v1_PluginActionApprovalNotice__Output } from '../../../verdor/core/v1/PluginActionApprovalNotice';
import type { ComputerControlStateNotice as _verdor_core_v1_ComputerControlStateNotice, ComputerControlStateNotice__Output as _verdor_core_v1_ComputerControlStateNotice__Output } from '../../../verdor/core/v1/ComputerControlStateNotice';
import type { SessionRightSideChangedNotice as _verdor_core_v1_SessionRightSideChangedNotice, SessionRightSideChangedNotice__Output as _verdor_core_v1_SessionRightSideChangedNotice__Output } from '../../../verdor/core/v1/SessionRightSideChangedNotice';
import type { Long } from '@grpc/proto-loader';

export interface NoticeFrame {
  'noticeId'?: (number | string | Long);
  'timestampUnixMs'?: (number | string | Long);
  'heartbeat'?: (_verdor_core_v1_NoticeHeartbeat | null);
  'sessionChanged'?: (_verdor_core_v1_SessionChangedNotice | null);
  'approvalPending'?: (_verdor_core_v1_ApprovalPendingNotice | null);
  'approvalResolved'?: (_verdor_core_v1_ApprovalResolvedNotice | null);
  'backgroundTask'?: (_verdor_core_v1_BackgroundTaskNotice | null);
  'daemonStatus'?: (_verdor_core_v1_DaemonStatusNotice | null);
  'pluginStateChanged'?: (_verdor_core_v1_PluginStateChangedNotice | null);
  'pluginUiEffect'?: (_verdor_core_v1_PluginUiEffectNotice | null);
  'pluginViewPatched'?: (_verdor_core_v1_PluginViewPatchedNotice | null);
  'workspaceFsChanged'?: (_verdor_core_v1_WorkspaceFsChangedNotice | null);
  'projectTopologyChanged'?: (_verdor_core_v1_ProjectTopologyChangedNotice | null);
  'subSessionChanged'?: (_verdor_core_v1_SubSessionChangedNotice | null);
  'daemonUpdate'?: (_verdor_core_v1_DaemonUpdateNotice | null);
  'repoDescription'?: (_verdor_core_v1_RepoDescriptionNotice | null);
  'repoRenameProposal'?: (_verdor_core_v1_RepoRenameProposalNotice | null);
  'quotaThreshold'?: (_verdor_core_v1_QuotaThresholdNotice | null);
  'noticeGap'?: (_verdor_core_v1_NoticeGapEvent | null);
  'configChanged'?: (_verdor_core_v1_ConfigChangedNotice | null);
  'harnessCatalogChanged'?: (_verdor_core_v1_HarnessCatalogChangedNotice | null);
  'repoLibraryChanged'?: (_verdor_core_v1_RepoLibraryChangedNotice | null);
  'browserControlState'?: (_verdor_core_v1_BrowserControlStateNotice | null);
  'pluginActionApproval'?: (_verdor_core_v1_PluginActionApprovalNotice | null);
  'computerControlState'?: (_verdor_core_v1_ComputerControlStateNotice | null);
  'sessionRightSideChanged'?: (_verdor_core_v1_SessionRightSideChangedNotice | null);
  'payload'?: "heartbeat"|"sessionChanged"|"approvalPending"|"approvalResolved"|"backgroundTask"|"daemonStatus"|"pluginStateChanged"|"pluginUiEffect"|"pluginViewPatched"|"workspaceFsChanged"|"projectTopologyChanged"|"subSessionChanged"|"daemonUpdate"|"repoDescription"|"repoRenameProposal"|"quotaThreshold"|"noticeGap"|"configChanged"|"harnessCatalogChanged"|"repoLibraryChanged"|"browserControlState"|"pluginActionApproval"|"computerControlState"|"sessionRightSideChanged";
}

export interface NoticeFrame__Output {
  'noticeId': (string);
  'timestampUnixMs': (string);
  'heartbeat'?: (_verdor_core_v1_NoticeHeartbeat__Output | null);
  'sessionChanged'?: (_verdor_core_v1_SessionChangedNotice__Output | null);
  'approvalPending'?: (_verdor_core_v1_ApprovalPendingNotice__Output | null);
  'approvalResolved'?: (_verdor_core_v1_ApprovalResolvedNotice__Output | null);
  'backgroundTask'?: (_verdor_core_v1_BackgroundTaskNotice__Output | null);
  'daemonStatus'?: (_verdor_core_v1_DaemonStatusNotice__Output | null);
  'pluginStateChanged'?: (_verdor_core_v1_PluginStateChangedNotice__Output | null);
  'pluginUiEffect'?: (_verdor_core_v1_PluginUiEffectNotice__Output | null);
  'pluginViewPatched'?: (_verdor_core_v1_PluginViewPatchedNotice__Output | null);
  'workspaceFsChanged'?: (_verdor_core_v1_WorkspaceFsChangedNotice__Output | null);
  'projectTopologyChanged'?: (_verdor_core_v1_ProjectTopologyChangedNotice__Output | null);
  'subSessionChanged'?: (_verdor_core_v1_SubSessionChangedNotice__Output | null);
  'daemonUpdate'?: (_verdor_core_v1_DaemonUpdateNotice__Output | null);
  'repoDescription'?: (_verdor_core_v1_RepoDescriptionNotice__Output | null);
  'repoRenameProposal'?: (_verdor_core_v1_RepoRenameProposalNotice__Output | null);
  'quotaThreshold'?: (_verdor_core_v1_QuotaThresholdNotice__Output | null);
  'noticeGap'?: (_verdor_core_v1_NoticeGapEvent__Output | null);
  'configChanged'?: (_verdor_core_v1_ConfigChangedNotice__Output | null);
  'harnessCatalogChanged'?: (_verdor_core_v1_HarnessCatalogChangedNotice__Output | null);
  'repoLibraryChanged'?: (_verdor_core_v1_RepoLibraryChangedNotice__Output | null);
  'browserControlState'?: (_verdor_core_v1_BrowserControlStateNotice__Output | null);
  'pluginActionApproval'?: (_verdor_core_v1_PluginActionApprovalNotice__Output | null);
  'computerControlState'?: (_verdor_core_v1_ComputerControlStateNotice__Output | null);
  'sessionRightSideChanged'?: (_verdor_core_v1_SessionRightSideChangedNotice__Output | null);
  'payload'?: "heartbeat"|"sessionChanged"|"approvalPending"|"approvalResolved"|"backgroundTask"|"daemonStatus"|"pluginStateChanged"|"pluginUiEffect"|"pluginViewPatched"|"workspaceFsChanged"|"projectTopologyChanged"|"subSessionChanged"|"daemonUpdate"|"repoDescription"|"repoRenameProposal"|"quotaThreshold"|"noticeGap"|"configChanged"|"harnessCatalogChanged"|"repoLibraryChanged"|"browserControlState"|"pluginActionApproval"|"computerControlState"|"sessionRightSideChanged";
}
