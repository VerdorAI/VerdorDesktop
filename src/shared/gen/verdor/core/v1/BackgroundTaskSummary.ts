// Original file: proto/verdor/core/v1/background.proto

import type { TaskScope as _verdor_core_v1_TaskScope, TaskScope__Output as _verdor_core_v1_TaskScope__Output } from '../../../verdor/core/v1/TaskScope';
import type { TaskStatus as _verdor_core_v1_TaskStatus, TaskStatus__Output as _verdor_core_v1_TaskStatus__Output } from '../../../verdor/core/v1/TaskStatus';
import type { Long } from '@grpc/proto-loader';

export interface BackgroundTaskSummary {
  'taskId'?: (string);
  'sessionId'?: (string);
  'workspaceRoot'?: (string);
  'scope'?: (_verdor_core_v1_TaskScope);
  'status'?: (_verdor_core_v1_TaskStatus);
  'title'?: (string);
  'kind'?: (string);
  'command'?: (string);
  'cols'?: (number);
  'rows'?: (number);
  'exitCode'?: (number);
  'viewportOwnerClientId'?: (string);
  'createdUnixMs'?: (number | string | Long);
  'updatedUnixMs'?: (number | string | Long);
}

export interface BackgroundTaskSummary__Output {
  'taskId': (string);
  'sessionId': (string);
  'workspaceRoot': (string);
  'scope': (_verdor_core_v1_TaskScope__Output);
  'status': (_verdor_core_v1_TaskStatus__Output);
  'title': (string);
  'kind': (string);
  'command': (string);
  'cols': (number);
  'rows': (number);
  'exitCode': (number);
  'viewportOwnerClientId': (string);
  'createdUnixMs': (string);
  'updatedUnixMs': (string);
}
