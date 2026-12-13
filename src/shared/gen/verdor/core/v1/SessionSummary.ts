// Original file: proto/verdor/core/v1/session.proto

import type { HarnessKind as _verdor_core_v1_HarnessKind, HarnessKind__Output as _verdor_core_v1_HarnessKind__Output } from '../../../verdor/core/v1/HarnessKind';
import type { HarnessCapabilities as _verdor_core_v1_HarnessCapabilities, HarnessCapabilities__Output as _verdor_core_v1_HarnessCapabilities__Output } from '../../../verdor/core/v1/HarnessCapabilities';
import type { InstructionSnapshotMeta as _verdor_core_v1_InstructionSnapshotMeta, InstructionSnapshotMeta__Output as _verdor_core_v1_InstructionSnapshotMeta__Output } from '../../../verdor/core/v1/InstructionSnapshotMeta';
import type { TurnStatus as _verdor_core_v1_TurnStatus, TurnStatus__Output as _verdor_core_v1_TurnStatus__Output } from '../../../verdor/core/v1/TurnStatus';
import type { ProjectMount as _verdor_core_v1_ProjectMount, ProjectMount__Output as _verdor_core_v1_ProjectMount__Output } from '../../../verdor/core/v1/ProjectMount';
import type { SessionConfigOption as _verdor_core_v1_SessionConfigOption, SessionConfigOption__Output as _verdor_core_v1_SessionConfigOption__Output } from '../../../verdor/core/v1/SessionConfigOption';
import type { SessionTagBinding as _verdor_core_v1_SessionTagBinding, SessionTagBinding__Output as _verdor_core_v1_SessionTagBinding__Output } from '../../../verdor/core/v1/SessionTagBinding';
import type { ArchiveWorktreeState as _verdor_core_v1_ArchiveWorktreeState, ArchiveWorktreeState__Output as _verdor_core_v1_ArchiveWorktreeState__Output } from '../../../verdor/core/v1/ArchiveWorktreeState';
import type { Long } from '@grpc/proto-loader';

export interface SessionSummary {
  'sessionId'?: (string);
  'title'?: (string);
  'workspaceRoot'?: (string);
  'effectiveCwd'?: (string);
  'worktreePath'?: (string);
  'worktreeBranch'?: (string);
  'harnessKind'?: (_verdor_core_v1_HarnessKind);
  'harnessCapabilities'?: (_verdor_core_v1_HarnessCapabilities | null);
  'externalSessionId'?: (string);
  'instructionMeta'?: (_verdor_core_v1_InstructionSnapshotMeta | null);
  'latestSeq'?: (number | string | Long);
  'activeTurnId'?: (string);
  'turnStatus'?: (_verdor_core_v1_TurnStatus);
  'createdUnixMs'?: (number | string | Long);
  'updatedUnixMs'?: (number | string | Long);
  'modelProvider'?: (string);
  'modelId'?: (string);
  'undoCount'?: (number);
  'projectId'?: (string);
  'projectHash'?: (string);
  'mountedRepos'?: (_verdor_core_v1_ProjectMount)[];
  'parentSessionId'?: (string);
  'subsessionDepth'?: (number);
  'subsessionState'?: (string);
  'spawnPurpose'?: (string);
  'configOptions'?: (_verdor_core_v1_SessionConfigOption)[];
  'tags'?: (_verdor_core_v1_SessionTagBinding)[];
  'lastReadSeq'?: (number | string | Long);
  'pendingContextDeltaCount'?: (number);
  'pinned'?: (boolean);
  'forkedFromSessionId'?: (string);
  'redoCount'?: (number);
  'archivedUnixMs'?: (number | string | Long);
  'hasArchiveSnapshot'?: (boolean);
  'archiveWorktreeState'?: (_verdor_core_v1_ArchiveWorktreeState);
  'providerId'?: (string);
}

export interface SessionSummary__Output {
  'sessionId': (string);
  'title': (string);
  'workspaceRoot': (string);
  'effectiveCwd': (string);
  'worktreePath': (string);
  'worktreeBranch': (string);
  'harnessKind': (_verdor_core_v1_HarnessKind__Output);
  'harnessCapabilities': (_verdor_core_v1_HarnessCapabilities__Output | null);
  'externalSessionId': (string);
  'instructionMeta': (_verdor_core_v1_InstructionSnapshotMeta__Output | null);
  'latestSeq': (string);
  'activeTurnId': (string);
  'turnStatus': (_verdor_core_v1_TurnStatus__Output);
  'createdUnixMs': (string);
  'updatedUnixMs': (string);
  'modelProvider': (string);
  'modelId': (string);
  'undoCount': (number);
  'projectId': (string);
  'projectHash': (string);
  'mountedRepos': (_verdor_core_v1_ProjectMount__Output)[];
  'parentSessionId': (string);
  'subsessionDepth': (number);
  'subsessionState': (string);
  'spawnPurpose': (string);
  'configOptions': (_verdor_core_v1_SessionConfigOption__Output)[];
  'tags': (_verdor_core_v1_SessionTagBinding__Output)[];
  'lastReadSeq': (string);
  'pendingContextDeltaCount': (number);
  'pinned': (boolean);
  'forkedFromSessionId': (string);
  'redoCount': (number);
  'archivedUnixMs': (string);
  'hasArchiveSnapshot': (boolean);
  'archiveWorktreeState': (_verdor_core_v1_ArchiveWorktreeState__Output);
  'providerId': (string);
}
