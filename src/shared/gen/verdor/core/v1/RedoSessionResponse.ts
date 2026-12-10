// Original file: proto/verdor/core/v1/session.proto

import type { SessionSummary as _verdor_core_v1_SessionSummary, SessionSummary__Output as _verdor_core_v1_SessionSummary__Output } from '../../../verdor/core/v1/SessionSummary';
import type { RollbackMode as _verdor_core_v1_RollbackMode, RollbackMode__Output as _verdor_core_v1_RollbackMode__Output } from '../../../verdor/core/v1/RollbackMode';
import type { Long } from '@grpc/proto-loader';

export interface RedoSessionResponse {
  'session'?: (_verdor_core_v1_SessionSummary | null);
  'seq'?: (number | string | Long);
  'redoneTurns'?: (number);
  'restoredFilesCount'?: (number);
  'redoneMode'?: (_verdor_core_v1_RollbackMode);
}

export interface RedoSessionResponse__Output {
  'session': (_verdor_core_v1_SessionSummary__Output | null);
  'seq': (string);
  'redoneTurns': (number);
  'restoredFilesCount': (number);
  'redoneMode': (_verdor_core_v1_RollbackMode__Output);
}
