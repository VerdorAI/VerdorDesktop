// Original file: proto/verdor/core/v1/session.proto

import type { HarnessKind as _verdor_core_v1_HarnessKind, HarnessKind__Output as _verdor_core_v1_HarnessKind__Output } from '../../../verdor/core/v1/HarnessKind';

export interface ContinuationTargetRef {
  'providerId'?: (string);
  'harnessKind'?: (_verdor_core_v1_HarnessKind);
  'modelProvider'?: (string);
  'modelId'?: (string);
  'harnessOptions'?: ({[key: string]: string});
  'accountId'?: (string);
}

export interface ContinuationTargetRef__Output {
  'providerId': (string);
  'harnessKind': (_verdor_core_v1_HarnessKind__Output);
  'modelProvider': (string);
  'modelId': (string);
  'harnessOptions': ({[key: string]: string});
  'accountId': (string);
}
