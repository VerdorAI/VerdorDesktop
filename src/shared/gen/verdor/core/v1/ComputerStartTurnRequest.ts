// Original file: proto/verdor/core/v1/computer.proto

import type { SubmitTurnCommand as _verdor_core_v1_SubmitTurnCommand, SubmitTurnCommand__Output as _verdor_core_v1_SubmitTurnCommand__Output } from '../../../verdor/core/v1/SubmitTurnCommand';

export interface ComputerStartTurnRequest {
  'startId'?: (string);
  'sessionId'?: (string);
  'clientCmdId'?: (string);
  'commitTicket'?: (string);
  'submitTurn'?: (_verdor_core_v1_SubmitTurnCommand | null);
  'localLockAcquired'?: (boolean);
  'independentStopReady'?: (boolean);
  'visibleIndicatorReady'?: (boolean);
}

export interface ComputerStartTurnRequest__Output {
  'startId': (string);
  'sessionId': (string);
  'clientCmdId': (string);
  'commitTicket': (string);
  'submitTurn': (_verdor_core_v1_SubmitTurnCommand__Output | null);
  'localLockAcquired': (boolean);
  'independentStopReady': (boolean);
  'visibleIndicatorReady': (boolean);
}
