// Original file: proto/verdor/core/v1/session.proto

import type { QuickShellContentBlock as _verdor_core_v1_QuickShellContentBlock, QuickShellContentBlock__Output as _verdor_core_v1_QuickShellContentBlock__Output } from '../../../verdor/core/v1/QuickShellContentBlock';

export interface QuickShellUpdatedEvent {
  'messageId'?: (string);
  'block'?: (_verdor_core_v1_QuickShellContentBlock | null);
}

export interface QuickShellUpdatedEvent__Output {
  'messageId': (string);
  'block': (_verdor_core_v1_QuickShellContentBlock__Output | null);
}
