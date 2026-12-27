// Original file: proto/verdor/core/v1/session.proto

import type { PlanEntryStatus as _verdor_core_v1_PlanEntryStatus, PlanEntryStatus__Output as _verdor_core_v1_PlanEntryStatus__Output } from '../../../verdor/core/v1/PlanEntryStatus';

export interface SessionPlanEntry {
  'id'?: (string);
  'content'?: (string);
  'activeLabel'?: (string);
  'description'?: (string);
  'status'?: (_verdor_core_v1_PlanEntryStatus);
  'priority'?: (string);
  'blockedBy'?: (string)[];
  'owner'?: (string);
}

export interface SessionPlanEntry__Output {
  'id': (string);
  'content': (string);
  'activeLabel': (string);
  'description': (string);
  'status': (_verdor_core_v1_PlanEntryStatus__Output);
  'priority': (string);
  'blockedBy': (string)[];
  'owner': (string);
}
