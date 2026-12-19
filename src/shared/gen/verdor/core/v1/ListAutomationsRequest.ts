// Original file: proto/verdor/core/v1/automation.proto

import type { AutomationTriggerKind as _verdor_core_v1_AutomationTriggerKind, AutomationTriggerKind__Output as _verdor_core_v1_AutomationTriggerKind__Output } from '../../../verdor/core/v1/AutomationTriggerKind';

export interface ListAutomationsRequest {
  'projectId'?: (string);
  'triggerKind'?: (_verdor_core_v1_AutomationTriggerKind);
}

export interface ListAutomationsRequest__Output {
  'projectId': (string);
  'triggerKind': (_verdor_core_v1_AutomationTriggerKind__Output);
}
