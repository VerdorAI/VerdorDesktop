// Original file: proto/zephyr/core/v1/session.proto

import type { HarnessKind as _zephyr_core_v1_HarnessKind, HarnessKind__Output as _zephyr_core_v1_HarnessKind__Output } from '../../../zephyr/core/v1/HarnessKind';
import type { WorktreeMode as _zephyr_core_v1_WorktreeMode, WorktreeMode__Output as _zephyr_core_v1_WorktreeMode__Output } from '../../../zephyr/core/v1/WorktreeMode';

export interface CreateSessionRequest {
  'workspaceRoot'?: (string);
  'harnessKind'?: (_zephyr_core_v1_HarnessKind);
  'title'?: (string);
  'worktreeMode'?: (_zephyr_core_v1_WorktreeMode);
  'worktreeBranch'?: (string);
  'modelProvider'?: (string);
  'modelId'?: (string);
  'harnessOptions'?: ({[key: string]: string});
}

export interface CreateSessionRequest__Output {
  'workspaceRoot': (string);
  'harnessKind': (_zephyr_core_v1_HarnessKind__Output);
  'title': (string);
  'worktreeMode': (_zephyr_core_v1_WorktreeMode__Output);
  'worktreeBranch': (string);
  'modelProvider': (string);
  'modelId': (string);
  'harnessOptions': ({[key: string]: string});
}
