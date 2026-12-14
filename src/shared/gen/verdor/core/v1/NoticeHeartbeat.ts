// Original file: proto/verdor/core/v1/notice.proto

import type { StreamRecoveryInfo as _verdor_core_v1_StreamRecoveryInfo, StreamRecoveryInfo__Output as _verdor_core_v1_StreamRecoveryInfo__Output } from '../../../verdor/core/v1/StreamRecoveryInfo';

export interface NoticeHeartbeat {
  'daemonEpoch'?: (string);
  'recovery'?: (_verdor_core_v1_StreamRecoveryInfo | null);
}

export interface NoticeHeartbeat__Output {
  'daemonEpoch': (string);
  'recovery': (_verdor_core_v1_StreamRecoveryInfo__Output | null);
}
