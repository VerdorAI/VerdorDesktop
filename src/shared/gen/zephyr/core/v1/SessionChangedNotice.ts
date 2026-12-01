// Original file: proto/zephyr/core/v1/notice.proto

import type { TurnStatus as _zephyr_core_v1_TurnStatus, TurnStatus__Output as _zephyr_core_v1_TurnStatus__Output } from '../../../zephyr/core/v1/TurnStatus';
import type { Long } from '@grpc/proto-loader';

export interface SessionChangedNotice {
  'sessionId'?: (string);
  'action'?: (string);
  'title'?: (string);
  'turnStatus'?: (_zephyr_core_v1_TurnStatus);
  'latestSeq'?: (number | string | Long);
}

export interface SessionChangedNotice__Output {
  'sessionId': (string);
  'action': (string);
  'title': (string);
  'turnStatus': (_zephyr_core_v1_TurnStatus__Output);
  'latestSeq': (string);
}
