// Original file: proto/verdor/core/v1/automation.proto

import type { AutomationTriggerKind as _verdor_core_v1_AutomationTriggerKind, AutomationTriggerKind__Output as _verdor_core_v1_AutomationTriggerKind__Output } from '../../../verdor/core/v1/AutomationTriggerKind';
import type { AutomationTimeRuleConfig as _verdor_core_v1_AutomationTimeRuleConfig, AutomationTimeRuleConfig__Output as _verdor_core_v1_AutomationTimeRuleConfig__Output } from '../../../verdor/core/v1/AutomationTimeRuleConfig';
import type { AutomationGitTriggerConfig as _verdor_core_v1_AutomationGitTriggerConfig, AutomationGitTriggerConfig__Output as _verdor_core_v1_AutomationGitTriggerConfig__Output } from '../../../verdor/core/v1/AutomationGitTriggerConfig';
import type { AutomationWebhookTriggerConfig as _verdor_core_v1_AutomationWebhookTriggerConfig, AutomationWebhookTriggerConfig__Output as _verdor_core_v1_AutomationWebhookTriggerConfig__Output } from '../../../verdor/core/v1/AutomationWebhookTriggerConfig';
import type { AutomationSessionMode as _verdor_core_v1_AutomationSessionMode, AutomationSessionMode__Output as _verdor_core_v1_AutomationSessionMode__Output } from '../../../verdor/core/v1/AutomationSessionMode';
import type { HarnessKind as _verdor_core_v1_HarnessKind, HarnessKind__Output as _verdor_core_v1_HarnessKind__Output } from '../../../verdor/core/v1/HarnessKind';
import type { AutomationRunSummary as _verdor_core_v1_AutomationRunSummary, AutomationRunSummary__Output as _verdor_core_v1_AutomationRunSummary__Output } from '../../../verdor/core/v1/AutomationRunSummary';
import type { Long } from '@grpc/proto-loader';

export interface AutomationSchedule {
  'scheduleId'?: (string);
  'revision'?: (number | string | Long);
  'enabled'?: (boolean);
  'title'?: (string);
  'triggerKind'?: (_verdor_core_v1_AutomationTriggerKind);
  'timeRule'?: (_verdor_core_v1_AutomationTimeRuleConfig | null);
  'gitTrigger'?: (_verdor_core_v1_AutomationGitTriggerConfig | null);
  'webhookTrigger'?: (_verdor_core_v1_AutomationWebhookTriggerConfig | null);
  'anchorUnixMs'?: (number | string | Long);
  'nextUnixMs'?: (number | string | Long);
  'sessionMode'?: (_verdor_core_v1_AutomationSessionMode);
  'targetSessionId'?: (string);
  'projectId'?: (string);
  'workspaceRoot'?: (string);
  'harnessKind'?: (_verdor_core_v1_HarnessKind);
  'providerId'?: (string);
  'modelProvider'?: (string);
  'modelId'?: (string);
  'instructionText'?: (string);
  'maxRetries'?: (number);
  'busyPolicy'?: (string);
  'upcomingUnixMs'?: (number | string | Long)[];
  'createdUnixMs'?: (number | string | Long);
  'updatedUnixMs'?: (number | string | Long);
  'latestRun'?: (_verdor_core_v1_AutomationRunSummary | null);
  'accountId'?: (string);
}

export interface AutomationSchedule__Output {
  'scheduleId': (string);
  'revision': (string);
  'enabled': (boolean);
  'title': (string);
  'triggerKind': (_verdor_core_v1_AutomationTriggerKind__Output);
  'timeRule': (_verdor_core_v1_AutomationTimeRuleConfig__Output | null);
  'gitTrigger': (_verdor_core_v1_AutomationGitTriggerConfig__Output | null);
  'webhookTrigger': (_verdor_core_v1_AutomationWebhookTriggerConfig__Output | null);
  'anchorUnixMs': (string);
  'nextUnixMs': (string);
  'sessionMode': (_verdor_core_v1_AutomationSessionMode__Output);
  'targetSessionId': (string);
  'projectId': (string);
  'workspaceRoot': (string);
  'harnessKind': (_verdor_core_v1_HarnessKind__Output);
  'providerId': (string);
  'modelProvider': (string);
  'modelId': (string);
  'instructionText': (string);
  'maxRetries': (number);
  'busyPolicy': (string);
  'upcomingUnixMs': (string)[];
  'createdUnixMs': (string);
  'updatedUnixMs': (string);
  'latestRun': (_verdor_core_v1_AutomationRunSummary__Output | null);
  'accountId': (string);
}
