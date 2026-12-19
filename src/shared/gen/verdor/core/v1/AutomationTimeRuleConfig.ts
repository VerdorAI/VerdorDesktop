// Original file: proto/verdor/core/v1/automation.proto

import type { AutomationTimeRuleKind as _verdor_core_v1_AutomationTimeRuleKind, AutomationTimeRuleKind__Output as _verdor_core_v1_AutomationTimeRuleKind__Output } from '../../../verdor/core/v1/AutomationTimeRuleKind';
import type { Long } from '@grpc/proto-loader';

export interface AutomationTimeRuleConfig {
  'kind'?: (_verdor_core_v1_AutomationTimeRuleKind);
  'atUnixMs'?: (number | string | Long);
  'everySeconds'?: (number | string | Long);
  'cronExpr'?: (string);
  'timezone'?: (string);
}

export interface AutomationTimeRuleConfig__Output {
  'kind': (_verdor_core_v1_AutomationTimeRuleKind__Output);
  'atUnixMs': (string);
  'everySeconds': (string);
  'cronExpr': (string);
  'timezone': (string);
}
