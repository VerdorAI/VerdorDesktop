// Original file: proto/zephyr/core/v1/session.proto

import type { HarnessKind as _zephyr_core_v1_HarnessKind, HarnessKind__Output as _zephyr_core_v1_HarnessKind__Output } from '../../../zephyr/core/v1/HarnessKind';
import type { HarnessCapabilities as _zephyr_core_v1_HarnessCapabilities, HarnessCapabilities__Output as _zephyr_core_v1_HarnessCapabilities__Output } from '../../../zephyr/core/v1/HarnessCapabilities';
import type { TurnStatus as _zephyr_core_v1_TurnStatus, TurnStatus__Output as _zephyr_core_v1_TurnStatus__Output } from '../../../zephyr/core/v1/TurnStatus';
import type { PendingApproval as _zephyr_core_v1_PendingApproval, PendingApproval__Output as _zephyr_core_v1_PendingApproval__Output } from '../../../zephyr/core/v1/PendingApproval';
import type { Long } from '@grpc/proto-loader';

export interface WatchAttachedEvent {
  'daemonEpoch'?: (string);
  'latestSeq'?: (number | string | Long);
  'replayFromSeq'?: (number | string | Long);
  'harnessKind'?: (_zephyr_core_v1_HarnessKind);
  'harnessCapabilities'?: (_zephyr_core_v1_HarnessCapabilities | null);
  'activeTurnId'?: (string);
  'turnStatus'?: (_zephyr_core_v1_TurnStatus);
  'pendingApprovals'?: (_zephyr_core_v1_PendingApproval)[];
}

export interface WatchAttachedEvent__Output {
  'daemonEpoch': (string);
  'latestSeq': (string);
  'replayFromSeq': (string);
  'harnessKind': (_zephyr_core_v1_HarnessKind__Output);
  'harnessCapabilities': (_zephyr_core_v1_HarnessCapabilities__Output | null);
  'activeTurnId': (string);
  'turnStatus': (_zephyr_core_v1_TurnStatus__Output);
  'pendingApprovals': (_zephyr_core_v1_PendingApproval__Output)[];
}
