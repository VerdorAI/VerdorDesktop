// Original file: proto/verdor/core/v1/session.proto

import type { RollbackMode as _verdor_core_v1_RollbackMode, RollbackMode__Output as _verdor_core_v1_RollbackMode__Output } from '../../../verdor/core/v1/RollbackMode';

export interface RollbackSessionRequest {
  'sessionId'?: (string);
  'targetTurnId'?: (string);
  'steps'?: (number);
  'mode'?: (_verdor_core_v1_RollbackMode);
  'force'?: (boolean);
}

export interface RollbackSessionRequest__Output {
  'sessionId': (string);
  'targetTurnId': (string);
  'steps': (number);
  'mode': (_verdor_core_v1_RollbackMode__Output);
  'force': (boolean);
}
