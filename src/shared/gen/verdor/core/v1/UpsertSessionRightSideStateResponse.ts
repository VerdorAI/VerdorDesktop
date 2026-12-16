// Original file: proto/verdor/core/v1/session.proto

import type { SessionRightSideState as _verdor_core_v1_SessionRightSideState, SessionRightSideState__Output as _verdor_core_v1_SessionRightSideState__Output } from '../../../verdor/core/v1/SessionRightSideState';

export interface UpsertSessionRightSideStateResponse {
  'state'?: (_verdor_core_v1_SessionRightSideState | null);
  'conflict'?: (boolean);
}

export interface UpsertSessionRightSideStateResponse__Output {
  'state': (_verdor_core_v1_SessionRightSideState__Output | null);
  'conflict': (boolean);
}
