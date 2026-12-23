// Original file: proto/verdor/core/v1/background.proto

import type { TaskScope as _verdor_core_v1_TaskScope, TaskScope__Output as _verdor_core_v1_TaskScope__Output } from '../../../verdor/core/v1/TaskScope';

export interface ListBackgroundTasksRequest {
  'sessionId'?: (string);
  'workspaceRoot'?: (string);
  'scope'?: (_verdor_core_v1_TaskScope);
  'includeHistorical'?: (boolean);
  'includeAutomations'?: (boolean);
}

export interface ListBackgroundTasksRequest__Output {
  'sessionId': (string);
  'workspaceRoot': (string);
  'scope': (_verdor_core_v1_TaskScope__Output);
  'includeHistorical': (boolean);
  'includeAutomations': (boolean);
}
