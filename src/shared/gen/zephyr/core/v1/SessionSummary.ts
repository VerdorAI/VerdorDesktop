// Original file: proto/zephyr/core/v1/session.proto

import type { HarnessKind as _zephyr_core_v1_HarnessKind, HarnessKind__Output as _zephyr_core_v1_HarnessKind__Output } from '../../../zephyr/core/v1/HarnessKind';
import type { HarnessCapabilities as _zephyr_core_v1_HarnessCapabilities, HarnessCapabilities__Output as _zephyr_core_v1_HarnessCapabilities__Output } from '../../../zephyr/core/v1/HarnessCapabilities';
import type { InstructionSnapshotMeta as _zephyr_core_v1_InstructionSnapshotMeta, InstructionSnapshotMeta__Output as _zephyr_core_v1_InstructionSnapshotMeta__Output } from '../../../zephyr/core/v1/InstructionSnapshotMeta';
import type { TurnStatus as _zephyr_core_v1_TurnStatus, TurnStatus__Output as _zephyr_core_v1_TurnStatus__Output } from '../../../zephyr/core/v1/TurnStatus';
import type { Long } from '@grpc/proto-loader';

export interface SessionSummary {
  'sessionId'?: (string);
  'title'?: (string);
  'workspaceRoot'?: (string);
  'effectiveCwd'?: (string);
  'worktreePath'?: (string);
  'worktreeBranch'?: (string);
  'harnessKind'?: (_zephyr_core_v1_HarnessKind);
  'harnessCapabilities'?: (_zephyr_core_v1_HarnessCapabilities | null);
  'externalSessionId'?: (string);
  'instructionMeta'?: (_zephyr_core_v1_InstructionSnapshotMeta | null);
  'latestSeq'?: (number | string | Long);
  'activeTurnId'?: (string);
  'turnStatus'?: (_zephyr_core_v1_TurnStatus);
  'createdUnixMs'?: (number | string | Long);
  'updatedUnixMs'?: (number | string | Long);
  'modelProvider'?: (string);
  'modelId'?: (string);
  'undoCount'?: (number);
}

export interface SessionSummary__Output {
  'sessionId': (string);
  'title': (string);
  'workspaceRoot': (string);
  'effectiveCwd': (string);
  'worktreePath': (string);
  'worktreeBranch': (string);
  'harnessKind': (_zephyr_core_v1_HarnessKind__Output);
  'harnessCapabilities': (_zephyr_core_v1_HarnessCapabilities__Output | null);
  'externalSessionId': (string);
  'instructionMeta': (_zephyr_core_v1_InstructionSnapshotMeta__Output | null);
  'latestSeq': (string);
  'activeTurnId': (string);
  'turnStatus': (_zephyr_core_v1_TurnStatus__Output);
  'createdUnixMs': (string);
  'updatedUnixMs': (string);
  'modelProvider': (string);
  'modelId': (string);
  'undoCount': (number);
}
