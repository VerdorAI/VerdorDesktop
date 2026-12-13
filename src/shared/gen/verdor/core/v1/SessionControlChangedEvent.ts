// Original file: proto/verdor/core/v1/session.proto

import type { SessionControlMode as _verdor_core_v1_SessionControlMode, SessionControlMode__Output as _verdor_core_v1_SessionControlMode__Output } from '../../../verdor/core/v1/SessionControlMode';

export interface SessionControlChangedEvent {
  'previousMode'?: (_verdor_core_v1_SessionControlMode);
  'currentMode'?: (_verdor_core_v1_SessionControlMode);
  'changedByClientId'?: (string);
  'handbackSummary'?: (string);
}

export interface SessionControlChangedEvent__Output {
  'previousMode': (_verdor_core_v1_SessionControlMode__Output);
  'currentMode': (_verdor_core_v1_SessionControlMode__Output);
  'changedByClientId': (string);
  'handbackSummary': (string);
}
