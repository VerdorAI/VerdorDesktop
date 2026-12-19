// Original file: proto/verdor/core/v1/automation.proto

import type { AutomationTimeRuleConfig as _verdor_core_v1_AutomationTimeRuleConfig, AutomationTimeRuleConfig__Output as _verdor_core_v1_AutomationTimeRuleConfig__Output } from '../../../verdor/core/v1/AutomationTimeRuleConfig';

export interface PreviewAutomationScheduleRequest {
  'timeRule'?: (_verdor_core_v1_AutomationTimeRuleConfig | null);
  'count'?: (number);
}

export interface PreviewAutomationScheduleRequest__Output {
  'timeRule': (_verdor_core_v1_AutomationTimeRuleConfig__Output | null);
  'count': (number);
}
