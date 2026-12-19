// Original file: proto/verdor/core/v1/automation.proto

import type { AutomationRunSummary as _verdor_core_v1_AutomationRunSummary, AutomationRunSummary__Output as _verdor_core_v1_AutomationRunSummary__Output } from '../../../verdor/core/v1/AutomationRunSummary';

export interface ListAutomationRunsResponse {
  'runs'?: (_verdor_core_v1_AutomationRunSummary)[];
  'nextCursor'?: (string);
}

export interface ListAutomationRunsResponse__Output {
  'runs': (_verdor_core_v1_AutomationRunSummary__Output)[];
  'nextCursor': (string);
}
