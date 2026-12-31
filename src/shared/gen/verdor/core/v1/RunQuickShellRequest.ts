// Original file: proto/verdor/core/v1/background.proto

import type { QuickShellSource as _verdor_core_v1_QuickShellSource, QuickShellSource__Output as _verdor_core_v1_QuickShellSource__Output } from '../../../verdor/core/v1/QuickShellSource';

export interface RunQuickShellRequest {
  'sessionId'?: (string);
  'workingDir'?: (string);
  'command'?: (string);
  'shellHint'?: (string);
  'source'?: (_verdor_core_v1_QuickShellSource);
  'sourceMessageId'?: (string);
  'sourceBlockIndex'?: (number);
  'cols'?: (number);
  'rows'?: (number);
  'workspaceRoot'?: (string);
}

export interface RunQuickShellRequest__Output {
  'sessionId': (string);
  'workingDir': (string);
  'command': (string);
  'shellHint': (string);
  'source': (_verdor_core_v1_QuickShellSource__Output);
  'sourceMessageId': (string);
  'sourceBlockIndex': (number);
  'cols': (number);
  'rows': (number);
  'workspaceRoot': (string);
}
