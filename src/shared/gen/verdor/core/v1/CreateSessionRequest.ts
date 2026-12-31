// Original file: proto/verdor/core/v1/session.proto

import type { HarnessKind as _verdor_core_v1_HarnessKind, HarnessKind__Output as _verdor_core_v1_HarnessKind__Output } from '../../../verdor/core/v1/HarnessKind';
import type { WorktreeMode as _verdor_core_v1_WorktreeMode, WorktreeMode__Output as _verdor_core_v1_WorktreeMode__Output } from '../../../verdor/core/v1/WorktreeMode';
import type { SessionControlMode as _verdor_core_v1_SessionControlMode, SessionControlMode__Output as _verdor_core_v1_SessionControlMode__Output } from '../../../verdor/core/v1/SessionControlMode';
import type { ProjectMountSpec as _verdor_core_v1_ProjectMountSpec, ProjectMountSpec__Output as _verdor_core_v1_ProjectMountSpec__Output } from '../../../verdor/core/v1/ProjectMountSpec';

export interface CreateSessionRequest {
  'workspaceRoot'?: (string);
  'harnessKind'?: (_verdor_core_v1_HarnessKind);
  'title'?: (string);
  'worktreeMode'?: (_verdor_core_v1_WorktreeMode);
  'worktreeBranch'?: (string);
  'modelProvider'?: (string);
  'modelId'?: (string);
  'harnessOptions'?: ({[key: string]: string});
  'projectId'?: (string);
  'repoIds'?: (string)[];
  'parentSessionId'?: (string);
  'spawnPurpose'?: (string);
  'initialControlMode'?: (_verdor_core_v1_SessionControlMode);
  'spawnedBySessionId'?: (string);
  'handoverToUserAfterFirstTurn'?: (boolean);
  'providerId'?: (string);
  'titleIsPreview'?: (boolean);
  'accountId'?: (string);
  'workspaceId'?: (string);
  'deferHarnessOpen'?: (boolean);
  'initialTagIds'?: (string)[];
  'initialMounts'?: (_verdor_core_v1_ProjectMountSpec)[];
}

export interface CreateSessionRequest__Output {
  'workspaceRoot': (string);
  'harnessKind': (_verdor_core_v1_HarnessKind__Output);
  'title': (string);
  'worktreeMode': (_verdor_core_v1_WorktreeMode__Output);
  'worktreeBranch': (string);
  'modelProvider': (string);
  'modelId': (string);
  'harnessOptions': ({[key: string]: string});
  'projectId': (string);
  'repoIds': (string)[];
  'parentSessionId': (string);
  'spawnPurpose': (string);
  'initialControlMode': (_verdor_core_v1_SessionControlMode__Output);
  'spawnedBySessionId': (string);
  'handoverToUserAfterFirstTurn': (boolean);
  'providerId': (string);
  'titleIsPreview': (boolean);
  'accountId': (string);
  'workspaceId': (string);
  'deferHarnessOpen': (boolean);
  'initialTagIds': (string)[];
  'initialMounts': (_verdor_core_v1_ProjectMountSpec__Output)[];
}
