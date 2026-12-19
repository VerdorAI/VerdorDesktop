// Original file: proto/verdor/core/v1/automation.proto

import type { AutomationRunSummary as _verdor_core_v1_AutomationRunSummary, AutomationRunSummary__Output as _verdor_core_v1_AutomationRunSummary__Output } from '../../../verdor/core/v1/AutomationRunSummary';
import type { AutomationAttemptRecord as _verdor_core_v1_AutomationAttemptRecord, AutomationAttemptRecord__Output as _verdor_core_v1_AutomationAttemptRecord__Output } from '../../../verdor/core/v1/AutomationAttemptRecord';

export interface AutomationRunDetail {
  'run'?: (_verdor_core_v1_AutomationRunSummary | null);
  'attempts'?: (_verdor_core_v1_AutomationAttemptRecord)[];
}

export interface AutomationRunDetail__Output {
  'run': (_verdor_core_v1_AutomationRunSummary__Output | null);
  'attempts': (_verdor_core_v1_AutomationAttemptRecord__Output)[];
}
