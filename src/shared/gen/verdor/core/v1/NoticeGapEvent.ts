// Original file: proto/verdor/core/v1/notice.proto

import type { StreamRecoveryInfo as _verdor_core_v1_StreamRecoveryInfo, StreamRecoveryInfo__Output as _verdor_core_v1_StreamRecoveryInfo__Output } from '../../../verdor/core/v1/StreamRecoveryInfo';
import type { Long } from '@grpc/proto-loader';

export interface NoticeGapEvent {
  'requestedAfterNoticeId'?: (number | string | Long);
  'earliestAvailableNoticeId'?: (number | string | Long);
  'latestNoticeId'?: (number | string | Long);
  'reason'?: (string);
  'requiredResyncDomains'?: (string)[];
  'recovery'?: (_verdor_core_v1_StreamRecoveryInfo | null);
}

export interface NoticeGapEvent__Output {
  'requestedAfterNoticeId': (string);
  'earliestAvailableNoticeId': (string);
  'latestNoticeId': (string);
  'reason': (string);
  'requiredResyncDomains': (string)[];
  'recovery': (_verdor_core_v1_StreamRecoveryInfo__Output | null);
}
