// Original file: proto/verdor/core/v1/automation.proto

import type { AutomationSchedule as _verdor_core_v1_AutomationSchedule, AutomationSchedule__Output as _verdor_core_v1_AutomationSchedule__Output } from '../../../verdor/core/v1/AutomationSchedule';

export interface RotateAutomationWebhookSecretResponse {
  'schedule'?: (_verdor_core_v1_AutomationSchedule | null);
  'webhookSecret'?: (string);
}

export interface RotateAutomationWebhookSecretResponse__Output {
  'schedule': (_verdor_core_v1_AutomationSchedule__Output | null);
  'webhookSecret': (string);
}
