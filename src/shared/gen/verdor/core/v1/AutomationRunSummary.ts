// Original file: proto/verdor/core/v1/automation.proto

import type { AutomationTriggerKind as _verdor_core_v1_AutomationTriggerKind, AutomationTriggerKind__Output as _verdor_core_v1_AutomationTriggerKind__Output } from '../../../verdor/core/v1/AutomationTriggerKind';
import type { AutomationRunState as _verdor_core_v1_AutomationRunState, AutomationRunState__Output as _verdor_core_v1_AutomationRunState__Output } from '../../../verdor/core/v1/AutomationRunState';
import type { Long } from '@grpc/proto-loader';

export interface AutomationRunSummary {
  'runId'?: (string);
  'scheduleId'?: (string);
  'scheduleRevision'?: (number | string | Long);
  'source'?: (_verdor_core_v1_AutomationTriggerKind);
  'triggerKey'?: (string);
  'scheduledUnixMs'?: (number | string | Long);
  'triggeredUnixMs'?: (number | string | Long);
  'state'?: (_verdor_core_v1_AutomationRunState);
  'reasonCode'?: (string);
  'reasonMessage'?: (string);
  'sessionId'?: (string);
  'turnId'?: (string);
  'attemptNo'?: (number);
  'maxRetries'?: (number);
  'retryUnixMs'?: (number | string | Long);
  'startedUnixMs'?: (number | string | Long);
  'finishedUnixMs'?: (number | string | Long);
  'durationMs'?: (number | string | Long);
}

export interface AutomationRunSummary__Output {
  'runId': (string);
  'scheduleId': (string);
  'scheduleRevision': (string);
  'source': (_verdor_core_v1_AutomationTriggerKind__Output);
  'triggerKey': (string);
  'scheduledUnixMs': (string);
  'triggeredUnixMs': (string);
  'state': (_verdor_core_v1_AutomationRunState__Output);
  'reasonCode': (string);
  'reasonMessage': (string);
  'sessionId': (string);
  'turnId': (string);
  'attemptNo': (number);
  'maxRetries': (number);
  'retryUnixMs': (string);
  'startedUnixMs': (string);
  'finishedUnixMs': (string);
  'durationMs': (string);
}
