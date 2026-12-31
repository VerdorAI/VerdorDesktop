// Original file: proto/verdor/core/v1/session.proto

import type { QuickShellSource as _verdor_core_v1_QuickShellSource, QuickShellSource__Output as _verdor_core_v1_QuickShellSource__Output } from '../../../verdor/core/v1/QuickShellSource';
import type { TaskStatus as _verdor_core_v1_TaskStatus, TaskStatus__Output as _verdor_core_v1_TaskStatus__Output } from '../../../verdor/core/v1/TaskStatus';
import type { QuickShellContinuationState as _verdor_core_v1_QuickShellContinuationState, QuickShellContinuationState__Output as _verdor_core_v1_QuickShellContinuationState__Output } from '../../../verdor/core/v1/QuickShellContinuationState';
import type { Long } from '@grpc/proto-loader';

export interface QuickShellContentBlock {
  'taskId'?: (string);
  'command'?: (string);
  'workingDir'?: (string);
  'shellHint'?: (string);
  'source'?: (_verdor_core_v1_QuickShellSource);
  'status'?: (_verdor_core_v1_TaskStatus);
  'exitCode'?: (number);
  'hasExitCode'?: (boolean);
  'durationMs'?: (number | string | Long);
  'outputPreview'?: (string);
  'outputTruncated'?: (boolean);
  'totalLines'?: (number);
  'totalBytes'?: (number | string | Long);
  'rawLogRolled'?: (boolean);
  'binaryOmitted'?: (boolean);
  'transcriptAvailable'?: (boolean);
  'detectedLocalUrl'?: (string);
  'detachedToBackground'?: (boolean);
  'continuationState'?: (_verdor_core_v1_QuickShellContinuationState);
  'continuationTurnId'?: (string);
  'userNote'?: (string);
}

export interface QuickShellContentBlock__Output {
  'taskId': (string);
  'command': (string);
  'workingDir': (string);
  'shellHint': (string);
  'source': (_verdor_core_v1_QuickShellSource__Output);
  'status': (_verdor_core_v1_TaskStatus__Output);
  'exitCode': (number);
  'hasExitCode': (boolean);
  'durationMs': (string);
  'outputPreview': (string);
  'outputTruncated': (boolean);
  'totalLines': (number);
  'totalBytes': (string);
  'rawLogRolled': (boolean);
  'binaryOmitted': (boolean);
  'transcriptAvailable': (boolean);
  'detectedLocalUrl': (string);
  'detachedToBackground': (boolean);
  'continuationState': (_verdor_core_v1_QuickShellContinuationState__Output);
  'continuationTurnId': (string);
  'userNote': (string);
}
