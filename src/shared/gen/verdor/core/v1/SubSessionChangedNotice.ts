// Original file: proto/verdor/core/v1/notice.proto

import type { SessionControlMode as _verdor_core_v1_SessionControlMode, SessionControlMode__Output as _verdor_core_v1_SessionControlMode__Output } from '../../../verdor/core/v1/SessionControlMode';
import type { HarnessKind as _verdor_core_v1_HarnessKind, HarnessKind__Output as _verdor_core_v1_HarnessKind__Output } from '../../../verdor/core/v1/HarnessKind';

export interface SubSessionChangedNotice {
  'sessionId'?: (string);
  'parentSessionId'?: (string);
  'action'?: (string);
  'subsessionState'?: (string);
  'title'?: (string);
  'controlMode'?: (_verdor_core_v1_SessionControlMode);
  'harnessKind'?: (_verdor_core_v1_HarnessKind);
  'modelId'?: (string);
}

export interface SubSessionChangedNotice__Output {
  'sessionId': (string);
  'parentSessionId': (string);
  'action': (string);
  'subsessionState': (string);
  'title': (string);
  'controlMode': (_verdor_core_v1_SessionControlMode__Output);
  'harnessKind': (_verdor_core_v1_HarnessKind__Output);
  'modelId': (string);
}
