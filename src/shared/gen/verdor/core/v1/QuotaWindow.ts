// Original file: proto/verdor/core/v1/usage.proto

import type { QuotaPacingState as _verdor_core_v1_QuotaPacingState, QuotaPacingState__Output as _verdor_core_v1_QuotaPacingState__Output } from '../../../verdor/core/v1/QuotaPacingState';
import type { Long } from '@grpc/proto-loader';

export interface QuotaWindow {
  'windowId'?: (string);
  'label'?: (string);
  'scopeModel'?: (string);
  'usedPercent'?: (number | string);
  'windowDurationMins'?: (number);
  'resetsAtUnixMs'?: (number | string | Long);
  'pacing'?: (_verdor_core_v1_QuotaPacingState);
  'isPrimary'?: (boolean);
  'usedValue'?: (number | string);
  'limitValue'?: (number | string);
  'unit'?: (string);
  'groupId'?: (string);
  'applicableModelIds'?: (string)[];
  'observedAtUnixMs'?: (number | string | Long);
}

export interface QuotaWindow__Output {
  'windowId': (string);
  'label': (string);
  'scopeModel': (string);
  'usedPercent': (number);
  'windowDurationMins': (number);
  'resetsAtUnixMs': (string);
  'pacing': (_verdor_core_v1_QuotaPacingState__Output);
  'isPrimary': (boolean);
  'usedValue': (number);
  'limitValue': (number);
  'unit': (string);
  'groupId': (string);
  'applicableModelIds': (string)[];
  'observedAtUnixMs': (string);
}
