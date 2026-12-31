// Original file: proto/verdor/core/v1/background.proto

import type { TaskScope as _verdor_core_v1_TaskScope, TaskScope__Output as _verdor_core_v1_TaskScope__Output } from '../../../verdor/core/v1/TaskScope';
import type { TaskStatus as _verdor_core_v1_TaskStatus, TaskStatus__Output as _verdor_core_v1_TaskStatus__Output } from '../../../verdor/core/v1/TaskStatus';
import type { TaskCategory as _verdor_core_v1_TaskCategory, TaskCategory__Output as _verdor_core_v1_TaskCategory__Output } from '../../../verdor/core/v1/TaskCategory';
import type { TaskLogFormat as _verdor_core_v1_TaskLogFormat, TaskLogFormat__Output as _verdor_core_v1_TaskLogFormat__Output } from '../../../verdor/core/v1/TaskLogFormat';
import type { TaskCapabilities as _verdor_core_v1_TaskCapabilities, TaskCapabilities__Output as _verdor_core_v1_TaskCapabilities__Output } from '../../../verdor/core/v1/TaskCapabilities';
import type { TaskScheduleMeta as _verdor_core_v1_TaskScheduleMeta, TaskScheduleMeta__Output as _verdor_core_v1_TaskScheduleMeta__Output } from '../../../verdor/core/v1/TaskScheduleMeta';
import type { QuickShellSource as _verdor_core_v1_QuickShellSource, QuickShellSource__Output as _verdor_core_v1_QuickShellSource__Output } from '../../../verdor/core/v1/QuickShellSource';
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
  'category'?: (_verdor_core_v1_TaskCategory);
  'logFormat'?: (_verdor_core_v1_TaskLogFormat);
  'capabilities'?: (_verdor_core_v1_TaskCapabilities | null);
  'sourceEngine'?: (string);
  'externalTaskId'?: (string);
  'toolCallId'?: (string);
  'subagentId'?: (string);
  'detectedLocalUrl'?: (string);
  'scheduleMeta'?: (_verdor_core_v1_TaskScheduleMeta | null);
  'hasExitCode'?: (boolean);
  'logTruncated'?: (boolean);
  'logSizeBytes'?: (number | string | Long);
  'finishedUnixMs'?: (number | string | Long);
  'statusReason'?: (string);
  'workingDir'?: (string);
  'quickShellSource'?: (_verdor_core_v1_QuickShellSource);
  'transcriptAvailable'?: (boolean);
  'transcriptSizeBytes'?: (number | string | Long);
  'transcriptTotalLines'?: (number);
  'sourceMessageId'?: (string);
  'sourceBlockIndex'?: (number);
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
  'category': (_verdor_core_v1_TaskCategory__Output);
  'logFormat': (_verdor_core_v1_TaskLogFormat__Output);
  'capabilities': (_verdor_core_v1_TaskCapabilities__Output | null);
  'sourceEngine': (string);
  'externalTaskId': (string);
  'toolCallId': (string);
  'subagentId': (string);
  'detectedLocalUrl': (string);
  'scheduleMeta': (_verdor_core_v1_TaskScheduleMeta__Output | null);
  'hasExitCode': (boolean);
  'logTruncated': (boolean);
  'logSizeBytes': (string);
  'finishedUnixMs': (string);
  'statusReason': (string);
  'workingDir': (string);
  'quickShellSource': (_verdor_core_v1_QuickShellSource__Output);
  'transcriptAvailable': (boolean);
  'transcriptSizeBytes': (string);
  'transcriptTotalLines': (number);
  'sourceMessageId': (string);
  'sourceBlockIndex': (number);
}
