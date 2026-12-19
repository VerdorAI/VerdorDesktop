// Original file: proto/verdor/core/v1/automation.proto

import type { AutomationRunSummary as _verdor_core_v1_AutomationRunSummary, AutomationRunSummary__Output as _verdor_core_v1_AutomationRunSummary__Output } from '../../../verdor/core/v1/AutomationRunSummary';

export interface RunAutomationResponse {
  'run'?: (_verdor_core_v1_AutomationRunSummary | null);
  'deduplicated'?: (boolean);
}

export interface RunAutomationResponse__Output {
  'run': (_verdor_core_v1_AutomationRunSummary__Output | null);
  'deduplicated': (boolean);
}
