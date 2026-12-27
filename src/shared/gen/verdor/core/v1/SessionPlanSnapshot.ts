// Original file: proto/verdor/core/v1/session.proto

import type { PlanKind as _verdor_core_v1_PlanKind, PlanKind__Output as _verdor_core_v1_PlanKind__Output } from '../../../verdor/core/v1/PlanKind';
import type { SessionPlanEntry as _verdor_core_v1_SessionPlanEntry, SessionPlanEntry__Output as _verdor_core_v1_SessionPlanEntry__Output } from '../../../verdor/core/v1/SessionPlanEntry';
import type { Long } from '@grpc/proto-loader';

export interface SessionPlanSnapshot {
  'planId'?: (string);
  'subagentId'?: (string);
  'kind'?: (_verdor_core_v1_PlanKind);
  'title'?: (string);
  'explanation'?: (string);
  'entries'?: (_verdor_core_v1_SessionPlanEntry)[];
  'markdownContent'?: (string);
  'filePath'?: (string);
  'turnId'?: (string);
  'revision'?: (number | string | Long);
  'updatedUnixMs'?: (number | string | Long);
}

export interface SessionPlanSnapshot__Output {
  'planId': (string);
  'subagentId': (string);
  'kind': (_verdor_core_v1_PlanKind__Output);
  'title': (string);
  'explanation': (string);
  'entries': (_verdor_core_v1_SessionPlanEntry__Output)[];
  'markdownContent': (string);
  'filePath': (string);
  'turnId': (string);
  'revision': (string);
  'updatedUnixMs': (string);
}
