// Original file: proto/verdor/core/v1/notice.proto

import type { TurnStatus as _verdor_core_v1_TurnStatus, TurnStatus__Output as _verdor_core_v1_TurnStatus__Output } from '../../../verdor/core/v1/TurnStatus';
import type { SessionForegroundPhase as _verdor_core_v1_SessionForegroundPhase, SessionForegroundPhase__Output as _verdor_core_v1_SessionForegroundPhase__Output } from '../../../verdor/core/v1/SessionForegroundPhase';
import type { Long } from '@grpc/proto-loader';

export interface SessionChangedNotice {
  'sessionId'?: (string);
  'action'?: (string);
  'title'?: (string);
  'turnStatus'?: (_verdor_core_v1_TurnStatus);
  'latestSeq'?: (number | string | Long);
  'spawnedBySessionId'?: (string);
  'previewSummary'?: (string);
  'errorSummary'?: (string);
  'waitingForDecision'?: (boolean);
  'foregroundPhase'?: (_verdor_core_v1_SessionForegroundPhase);
}

export interface SessionChangedNotice__Output {
  'sessionId': (string);
  'action': (string);
  'title': (string);
  'turnStatus': (_verdor_core_v1_TurnStatus__Output);
  'latestSeq': (string);
  'spawnedBySessionId': (string);
  'previewSummary': (string);
  'errorSummary': (string);
  'waitingForDecision': (boolean);
  'foregroundPhase': (_verdor_core_v1_SessionForegroundPhase__Output);
}
