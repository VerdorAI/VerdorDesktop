// Original file: proto/verdor/core/v1/background.proto

import type { BackgroundTaskSummary as _verdor_core_v1_BackgroundTaskSummary, BackgroundTaskSummary__Output as _verdor_core_v1_BackgroundTaskSummary__Output } from '../../../verdor/core/v1/BackgroundTaskSummary';

export interface ControlBackgroundResponse {
  'ok'?: (boolean);
  'message'?: (string);
  'task'?: (_verdor_core_v1_BackgroundTaskSummary | null);
}

export interface ControlBackgroundResponse__Output {
  'ok': (boolean);
  'message': (string);
  'task': (_verdor_core_v1_BackgroundTaskSummary__Output | null);
}
