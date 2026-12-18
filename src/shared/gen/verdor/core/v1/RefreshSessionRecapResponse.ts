// Original file: proto/verdor/core/v1/session.proto

import type { SessionRecap as _verdor_core_v1_SessionRecap, SessionRecap__Output as _verdor_core_v1_SessionRecap__Output } from '../../../verdor/core/v1/SessionRecap';
import type { SessionRecapStatus as _verdor_core_v1_SessionRecapStatus, SessionRecapStatus__Output as _verdor_core_v1_SessionRecapStatus__Output } from '../../../verdor/core/v1/SessionRecapStatus';

export interface RefreshSessionRecapResponse {
  'recap'?: (_verdor_core_v1_SessionRecap | null);
  'status'?: (_verdor_core_v1_SessionRecapStatus | null);
}

export interface RefreshSessionRecapResponse__Output {
  'recap': (_verdor_core_v1_SessionRecap__Output | null);
  'status': (_verdor_core_v1_SessionRecapStatus__Output | null);
}
