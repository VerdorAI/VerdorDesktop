// Original file: proto/verdor/core/v1/session.proto

import type { QuickShellSource as _verdor_core_v1_QuickShellSource, QuickShellSource__Output as _verdor_core_v1_QuickShellSource__Output } from '../../../verdor/core/v1/QuickShellSource';

export interface RunQuickShellCommand {
  'command'?: (string);
  'workingDir'?: (string);
  'shellHint'?: (string);
  'source'?: (_verdor_core_v1_QuickShellSource);
  'autoContinueAi'?: (boolean);
  'cols'?: (number);
  'rows'?: (number);
  'modelProvider'?: (string);
  'modelId'?: (string);
  'workspaceRoot'?: (string);
}

export interface RunQuickShellCommand__Output {
  'command': (string);
  'workingDir': (string);
  'shellHint': (string);
  'source': (_verdor_core_v1_QuickShellSource__Output);
  'autoContinueAi': (boolean);
  'cols': (number);
  'rows': (number);
  'modelProvider': (string);
  'modelId': (string);
  'workspaceRoot': (string);
}
