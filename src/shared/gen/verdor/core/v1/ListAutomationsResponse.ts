// Original file: proto/verdor/core/v1/automation.proto

import type { AutomationSchedule as _verdor_core_v1_AutomationSchedule, AutomationSchedule__Output as _verdor_core_v1_AutomationSchedule__Output } from '../../../verdor/core/v1/AutomationSchedule';

export interface ListAutomationsResponse {
  'schedules'?: (_verdor_core_v1_AutomationSchedule)[];
  'automationEnabled'?: (boolean);
  'webhookEnabled'?: (boolean);
  'webhookListenAddr'?: (string);
  'activeRunCount'?: (number);
  'maxConcurrentRuns'?: (number);
}

export interface ListAutomationsResponse__Output {
  'schedules': (_verdor_core_v1_AutomationSchedule__Output)[];
  'automationEnabled': (boolean);
  'webhookEnabled': (boolean);
  'webhookListenAddr': (string);
  'activeRunCount': (number);
  'maxConcurrentRuns': (number);
}
