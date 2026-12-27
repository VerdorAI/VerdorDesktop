// Original file: proto/verdor/core/v1/session.proto

import type { SessionPlanSnapshot as _verdor_core_v1_SessionPlanSnapshot, SessionPlanSnapshot__Output as _verdor_core_v1_SessionPlanSnapshot__Output } from '../../../verdor/core/v1/SessionPlanSnapshot';

export interface PlanUpdatedEvent {
  'plan'?: (_verdor_core_v1_SessionPlanSnapshot | null);
  'removed'?: (boolean);
}

export interface PlanUpdatedEvent__Output {
  'plan': (_verdor_core_v1_SessionPlanSnapshot__Output | null);
  'removed': (boolean);
}
