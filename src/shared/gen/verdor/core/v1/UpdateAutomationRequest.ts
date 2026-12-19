// Original file: proto/verdor/core/v1/automation.proto

import type { AutomationScheduleInput as _verdor_core_v1_AutomationScheduleInput, AutomationScheduleInput__Output as _verdor_core_v1_AutomationScheduleInput__Output } from '../../../verdor/core/v1/AutomationScheduleInput';
import type { Long } from '@grpc/proto-loader';

export interface UpdateAutomationRequest {
  'scheduleId'?: (string);
  'expectedRevision'?: (number | string | Long);
  'input'?: (_verdor_core_v1_AutomationScheduleInput | null);
}

export interface UpdateAutomationRequest__Output {
  'scheduleId': (string);
  'expectedRevision': (string);
  'input': (_verdor_core_v1_AutomationScheduleInput__Output | null);
}
