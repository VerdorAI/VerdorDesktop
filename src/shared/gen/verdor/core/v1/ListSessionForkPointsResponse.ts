// Original file: proto/verdor/core/v1/session.proto

import type { SessionForkPoint as _verdor_core_v1_SessionForkPoint, SessionForkPoint__Output as _verdor_core_v1_SessionForkPoint__Output } from '../../../verdor/core/v1/SessionForkPoint';

export interface ListSessionForkPointsResponse {
  'points'?: (_verdor_core_v1_SessionForkPoint)[];
  'activeLeafId'?: (string);
}

export interface ListSessionForkPointsResponse__Output {
  'points': (_verdor_core_v1_SessionForkPoint__Output)[];
  'activeLeafId': (string);
}
